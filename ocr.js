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
 * 명함 인식을 위해 이미지 해상도를 높이고 흑백 대비를 강화합니다.
 */
function preprocessImageForOcr(imageDataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const targetWidth = Math.max(1400, Math.min(2200, img.width * 1.5));
      const scale = targetWidth / img.width;
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;

      // 그레이스케일 + 대비 강화 (명함의 작은 글씨 선명화)
      const contrast = 1.45;
      const intercept = 128 * (1 - contrast);

      for (let i = 0; i < d.length; i += 4) {
        const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const enhanced = Math.min(255, Math.max(0, gray * contrast + intercept));
        d[i] = enhanced;
        d[i + 1] = enhanced;
        d[i + 2] = enhanced;
      }

      ctx.putImageData(imgData, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(imageDataUrl);
    img.src = imageDataUrl;
  });
}

export async function recognizeBusinessCard(imageDataUrl, onProgress) {
  const worker = await getOcrWorker(onProgress);
  if (onProgress) onProgress(18, '사진 선명도 보정 중...');
  const processedUrl = await preprocessImageForOcr(imageDataUrl);

  const { data } = await worker.recognize(processedUrl);
  const rawText = (data && data.text) || '';
  const parsed = parseBusinessCardText(rawText);
  return { rawText, parsed };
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

    if (!result.role) {
      result.role = line;
      usedIndices.add(idx);
    }
  });

  // 7. 이름 추출 (자간 띄어쓰기 포함 "홍 길 동" 형태도 인식)
  if (!result.name) {
    for (let idx = 0; idx < lines.length; idx++) {
      if (usedIndices.has(idx)) continue;
      const cleanKor = lines[idx].replace(/\s+/g, '');
      if (/^[가-힣]{2,4}$/.test(cleanKor) && !roleKeywords.test(cleanKor)) {
        result.name = cleanKor;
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
