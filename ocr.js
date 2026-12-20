let workerPromise = null;

async function getOcrWorker(onProgress) {
  if (!window.Tesseract) {
    throw new Error('글자 인식 엔진을 불러오지 못했습니다. 인터넷 연결을 확인해주세요.');
  }
  if (!workerPromise) {
    workerPromise = (async () => {
      if (onProgress) onProgress(5, '글자 인식 엔진 준비 중...');
      const worker = await window.Tesseract.createWorker('kor+eng', 1, {
        logger: (info) => {
          if (!onProgress) return;
          if (info.status === 'loading tesseract core' || info.status === 'loading language traineddata') {
            onProgress(15, '한국어·영어 인식 데이터 불러오는 중...');
          } else if (info.status === 'recognizing text') {
            const pct = Math.max(20, Math.round((info.progress || 0) * 100));
            onProgress(pct, `명함 글자를 읽고 있습니다... (${pct}%)`);
          }
        }
      });
      await worker.setParameters({
        preserve_interword_spaces: '1',
        tessedit_pageseg_mode: '3'
      });
      return worker;
    })();
  }
  return workerPromise;
}

/**
 * 명함 인식을 위해 이미지를 회전(필요 시)하고 해상도 및 명암 대비를 최적화합니다.
 */
function preprocessImageForOcr(imageDataUrl, rotationDegrees = 0) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const targetWidth = Math.max(1500, Math.min(2200, Math.max(img.width, img.height) * 1.4));
      const baseScale = targetWidth / Math.max(img.width, img.height);
      const sw = Math.round(img.width * baseScale);
      const sh = Math.round(img.height * baseScale);

      const rad = (rotationDegrees * Math.PI) / 180;
      const isRightAngle = Math.abs(rotationDegrees) % 180 === 90;
      const cw = isRightAngle ? sh : sw;
      const ch = isRightAngle ? sw : sh;

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');

      ctx.translate(cw / 2, ch / 2);
      ctx.rotate(rad);
      ctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);

      const imgData = ctx.getImageData(0, 0, cw, ch);
      const d = imgData.data;

      // 1단계: 그레이스케일 변환 및 최소/최대 밝기 탐색 (샘플링)
      let minL = 255;
      let maxL = 0;
      const grays = new Uint8Array(cw * ch);
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
        grays[p] = g;
        if (g < minL) minL = g;
        if (g > maxL) maxL = g;
      }

      // 2단계: 히스토그램 스트레칭 + S-커브 대비 강화
      const range = Math.max(30, maxL - minL);
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        let norm = ((grays[p] - minL) / range) * 255;
        // 중간 톤 기준으로 글자는 어둡게, 배경은 밝게 강조
        norm = norm < 135 ? norm * 0.78 : Math.min(255, norm * 1.12 + 12);
        const val = Math.min(255, Math.max(0, Math.round(norm)));
        d[i] = val;
        d[i + 1] = val;
        d[i + 2] = val;
      }

      ctx.putImageData(imgData, 0, 0);
      resolve({ url: canvas.toDataURL('image/png'), width: img.width, height: img.height });
    };
    img.onerror = () => resolve({ url: imageDataUrl, width: 0, height: 0 });
    img.src = imageDataUrl;
  });
}

function countMeaningfulChars(text) {
  const matches = (text || '').match(/[가-힣a-zA-Z0-9]/g);
  return matches ? matches.length : 0;
}

export async function recognizeBusinessCard(imageDataUrl, onProgress) {
  const worker = await getOcrWorker(onProgress);
  if (onProgress) onProgress(18, '사진 선명도 보정 중...');

  const base = await preprocessImageForOcr(imageDataUrl, 0);
  const firstRes = await worker.recognize(base.url);
  let bestText = (firstRes.data && firstRes.data.text) || '';
  let bestScore = countMeaningfulChars(bestText);
  let bestRotation = 0;

  // 세로 사진이거나 글자가 18자 미만으로 너무 적게 읽혔다면 90도/-90도 방향도 자동 확인
  const isPortrait = base.height > base.width * 1.08;
  if (isPortrait || bestScore < 18) {
    for (const deg of [90, 270]) {
      if (onProgress) onProgress(65, '가로 방향 자동 맞춤 확인 중...');
      const rotated = await preprocessImageForOcr(imageDataUrl, deg);
      const res = await worker.recognize(rotated.url);
      const text = (res.data && res.data.text) || '';
      const score = countMeaningfulChars(text);
      if (score > bestScore + 5) {
        bestScore = score;
        bestText = text;
        bestRotation = deg;
      }
    }
  }

  const parsed = parseBusinessCardText(bestText);
  return { rawText: bestText, parsed, bestRotation };
}

const NON_NAME_WORDS = /^(주식회사|유한회사|사단법인|재단법인|대표이사|공동대표|대표|사장|부사장|전무|상무|이사|본부장|실장|팀장|부장|차장|과장|대리|주임|사원|매니저|책임|선임|수석|연구원|교수|원장|소장|센터장|지점장|지사장|국장|본부|영업팀|개발팀|기획팀|마케팅|인사팀|총무팀|재무팀|디자인|연구소|센터|서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|전화|팩스|모바일|휴대폰|이메일|주소|홈페이지|본사|지사|공장|빌딩|타워|오피스|아파트)$/;

function extractKoreanNameFromLine(line, roleKeywords) {
  // 괄호 안 내용, 한자, 영문, 특수기호 제거 후 앞뒤 공백 정리
  const withoutParens = line.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
  const cleaned = withoutParens
    .replace(/[一-龥a-zA-Z0-9.,/\\|•·:;_~"'`!@#$%^&*+=<>?()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  // 1) "홍 길 동" 처럼 한 글자씩 띄어져 있는 경우 합쳐서 검사
  const compact = cleaned.replace(/\s+/g, '');
  if (/^[가-힣]{2,4}$/.test(compact) && !NON_NAME_WORDS.test(compact) && !roleKeywords.test(compact)) {
    return compact;
  }

  // 2) 줄 안에 여러 한글 단어가 있을 때 (예: "영업부 홍길동 차장" 또는 "홍길동 수석")
  const tokens = cleaned.split(/\s+/);
  // 한 글자씩 3~4개 연속된 패턴 합치기 ("김 철 수 팀장" -> "김철수", "팀장")
  const mergedTokens = [];
  for (let i = 0; i < tokens.length; i++) {
    if (
      tokens[i].length === 1 &&
      i + 1 < tokens.length &&
      tokens[i + 1].length === 1
    ) {
      let combined = tokens[i];
      let j = i + 1;
      while (j < tokens.length && tokens[j].length === 1 && combined.length < 4) {
        combined += tokens[j];
        j++;
      }
      if (combined.length >= 2 && combined.length <= 4) {
        mergedTokens.push(combined);
        i = j - 1;
        continue;
      }
    }
    mergedTokens.push(tokens[i]);
  }

  for (const token of mergedTokens) {
    if (
      /^[가-힣]{2,4}$/.test(token) &&
      !NON_NAME_WORDS.test(token) &&
      !roleKeywords.test(token)
    ) {
      return token;
    }
  }

  return '';
}

export function parseBusinessCardText(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/[|•·▪▫▶▷◆◇]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 2);

  const result = {
    name: '',
    company: '',
    role: '',
    mobile: '',
    phone: '',
    email: '',
    website: '',
    address: '',
    lines
  };

  const usedIndices = new Set();

  // 1. 이메일 추출 (@ 주변 공백 보정)
  const emailRegex = /[a-zA-Z0-9._%+-]+\s*@\s*[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
  lines.forEach((line, idx) => {
    const match = line.match(emailRegex);
    if (match && !result.email) {
      result.email = match[0].replace(/\s+/g, '').toLowerCase();
      usedIndices.add(idx);
    }
  });

  // 2. 웹사이트 추출
  const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+|[a-zA-Z0-9-]+\.(co\.kr|kr|com|net|org|io|ai))/i;
  lines.forEach((line, idx) => {
    if (line.includes('@')) return;
    const match = line.match(urlRegex);
    if (match && !result.website) {
      result.website = match[0];
      usedIndices.add(idx);
    }
  });

  // 3. 전화번호 추출 (OCR 오타 O->0, l/I->1 보정 및 M/H.P/Tel/Fax 구분)
  const phoneLineRegex = /(\+?82[-\s.]?)?0\d{1,2}[-\s.)]*\d{3,4}[-\s.]*\d{4}/g;
  lines.forEach((line, idx) => {
    const lower = line.toLowerCase();
    const isFax = /\b(f|fax|팩스)\b/i.test(lower) || /^f[\s.:]/i.test(lower);
    const isMobileHint = /\b(m|mobile|hp|h\.p|cp|c\.p|휴대폰|핸드폰|모바일)\b/i.test(lower) || /^m[\s.:]/i.test(lower);

    // 숫자 구간 내 O->0, l->1 보정
    const fixedLine = line.replace(/(?<=\d)[Oo](?=\d)|(?<=[-\s.)])[Oo](?=\d)/g, '0')
                          .replace(/(?<=\d)[lI](?=\d)/g, '1');

    const matches = fixedLine.match(phoneLineRegex);
    if (!matches) return;

    for (const rawNum of matches) {
      const normalized = normalizePhone(rawNum);
      if (/^01[016789]/.test(normalized) || isMobileHint) {
        if (!result.mobile) {
          result.mobile = normalized;
          usedIndices.add(idx);
        }
      } else if (!isFax && !result.phone) {
        result.phone = normalized;
        usedIndices.add(idx);
      }
    }
  });

  // 4. 주소 추출
  const addressKeywords = /(특별시|광역시|특별자치시|경기도|강원도|충청|전라|경상|제주|시\s|구\s|군\s|로\s?\d|길\s?\d|대로\s?\d|번길|\d+층|\d+호|우\)\s?\d{5})/;
  lines.forEach((line, idx) => {
    if (usedIndices.has(idx)) return;
    if (addressKeywords.test(line) && line.length >= 7 && !result.address) {
      result.address = line.replace(/^(주소|본사|지사|ADD|Address)\s*[:.]?\s*/i, '').trim();
      usedIndices.add(idx);
    }
  });

  // 5. 회사명 추출
  const companyKeywords = /(\(주\)|㈜|주식회사|유한회사|사단법인|재단법인|Inc\.|Corp\.|Co\.,?\s*Ltd\.|LLC|엔터프라이즈|테크|시스템|솔루션|스튜디오|그룹|건설|산업|병원|의원|치과|한의원|약국|은행|증권|연구소|센터|협회|공단|대학교|학교|컴퍼니|파트너스|랩|Labs)/i;
  lines.forEach((line, idx) => {
    if (usedIndices.has(idx)) return;
    if (companyKeywords.test(line) && !result.company) {
      result.company = line;
      usedIndices.add(idx);
    }
  });

  // 6. 직책/부서 + 이름 분리 추출
  const roleKeywords = /(대표이사|공동대표|대표|사장|부사장|전무|상무|이사|본부장|실장|팀장|부장|차장|과장|대리|주임|사원|매니저|책임|선임|수석|연구원|교수|원장|소장|센터장|지점장|지사장|국장|실무자|CEO|CTO|CFO|COO|Director|Manager|Lead|Engineer|Designer|파트너|프로|PD)/i;

  lines.forEach((line, idx) => {
    if (usedIndices.has(idx)) return;
    if (!roleKeywords.test(line)) return;

    // 패턴 A: "홍길동 팀장" 또는 "홍 길 동 / 팀장"
    const nameFirst = line.match(/^([가-힣](?:\s?[가-힣]){1,3})\s*[\/,-]?\s*(.+)$/);
    if (nameFirst && roleKeywords.test(nameFirst[2])) {
      const cleanName = nameFirst[1].replace(/\s+/g, '');
      if (cleanName.length >= 2 && cleanName.length <= 4 && !result.name) {
        result.name = cleanName;
        result.role = nameFirst[2].trim();
        usedIndices.add(idx);
        return;
      }
    }

    // 패턴 B: "영업팀 팀장 홍길동" 또는 "대표 홍길동"
    const roleFirst = line.match(/^(.+?)\s+([가-힣]{2,4})$/);
    if (roleFirst && roleKeywords.test(roleFirst[1])) {
      if (!result.name) {
        result.name = roleFirst[2];
        result.role = roleFirst[1].trim();
        usedIndices.add(idx);
        return;
      }
    }

    if (!result.name) {
      const candidate = extractKoreanNameFromLine(line, roleKeywords);
      if (candidate) {
        result.name = candidate;
        const cleanedRole = line.replace(new RegExp(candidate.split('').join('\\s*')), '').replace(/^[\/,|·\-\s]+|[\/,|·\-\s]+$/g, '').trim();
        if (cleanedRole && !result.role) {
          result.role = cleanedRole;
        }
        usedIndices.add(idx);
        return;
      }
    }

    if (!result.role) {
      result.role = line;
      usedIndices.add(idx);
    }
  });

  // 7. 이름 추출 (특수문자·한자·영문 병기·자간 띄어쓰기 포함 유연 추출)
  if (!result.name) {
    for (let idx = 0; idx < lines.length; idx++) {
      if (usedIndices.has(idx)) continue;
      const candidate = extractKoreanNameFromLine(lines[idx], roleKeywords);
      if (candidate) {
        result.name = candidate;
        usedIndices.add(idx);
        break;
      }
    }
  }
  if (!result.name) {
    for (let idx = 0; idx < lines.length; idx++) {
      if (usedIndices.has(idx)) continue;
      const line = lines[idx];
      if (/^[A-Za-z][A-Za-z\s.-]{2,24}$/.test(line) && line.split(/\s+/).length <= 3) {
        result.name = line;
        usedIndices.add(idx);
        break;
      }
    }
  }

  // 8. 회사명이 비어 있으면 남은 첫 번째 적절한 줄을 회사명으로 추정
  if (!result.company) {
    for (let idx = 0; idx < lines.length; idx++) {
      if (usedIndices.has(idx)) continue;
      if (lines[idx].length >= 2 && lines[idx].length <= 30) {
        result.company = lines[idx];
        usedIndices.add(idx);
        break;
      }
    }
  }

  return result;
}

function normalizePhone(raw) {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('82')) {
    digits = '0' + digits.slice(2);
  }
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    if (digits.startsWith('02')) {
      return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`;
    }
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 9 && digits.startsWith('02')) {
    return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}`;
  }
  return raw.trim();
}
