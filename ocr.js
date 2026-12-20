let workerPromise = null;

async function getOcrWorker(onProgress) {
  if (!window.Tesseract) {
    throw new Error('글자 인식 엔진을 불러오지 못했습니다. 인터넷 연결을 확인해주세요.');
  }
  if (!workerPromise) {
    workerPromise = window.Tesseract.createWorker('kor+eng', 1, {
      logger: (info) => {
        if (onProgress && info.status === 'recognizing text') {
          onProgress(Math.round((info.progress || 0) * 100));
        }
      }
    });
  }
  return workerPromise;
}

export async function recognizeBusinessCard(imageDataUrl, onProgress) {
  const worker = await getOcrWorker(onProgress);
  const { data } = await worker.recognize(imageDataUrl);
  const rawText = (data && data.text) || '';
  const parsed = parseBusinessCardText(rawText);
  return { rawText, parsed };
}

export function parseBusinessCardText(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/[|•·]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 2);

  const result = {
    name: '',
    company: '',
    role: '',
    mobile: '',
    phone: '',
    email: '',
    website: '',
    address: ''
  };

  const usedIndices = new Set();

  // 1. 이메일 추출
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
  lines.forEach((line, idx) => {
    const match = line.match(emailRegex);
    if (match && !result.email) {
      result.email = match[0];
      usedIndices.add(idx);
    }
  });

  // 2. 웹사이트 추출
  const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+|[a-zA-Z0-9-]+\.(co\.kr|kr|com|net|org|io))/i;
  lines.forEach((line, idx) => {
    if (usedIndices.has(idx) && line.includes('@')) return;
    const match = line.match(urlRegex);
    if (match && !result.website && !line.includes('@')) {
      result.website = match[0];
      usedIndices.add(idx);
    }
  });

  // 3. 전화번호 추출 (휴대폰 vs 일반전화, 팩스 제외 우선)
  const phoneRegex = /(\+?82[-\s.]?)?0\d{1,2}[-\s.)]?\d{3,4}[-\s.]?\d{4}/g;
  lines.forEach((line, idx) => {
    const lower = line.toLowerCase();
    const isFax = /\b(f|fax|팩스)\b/i.test(lower);
    const matches = line.match(phoneRegex);
    if (!matches) return;

    for (const rawNum of matches) {
      const normalized = normalizePhone(rawNum);
      if (/^01[016789]/.test(normalized)) {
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
  const addressKeywords = /(특별시|광역시|특별자치시|도\s|시\s|구\s|군\s|로\s?\d|길\s?\d|대로|번길|층|호|우\)\d{5}|\d{5})/;
  lines.forEach((line, idx) => {
    if (usedIndices.has(idx)) return;
    if (addressKeywords.test(line) && line.length >= 8 && !result.address) {
      result.address = line.replace(/^(주소|ADD|Address)\s*[:.]?\s*/i, '').trim();
      usedIndices.add(idx);
    }
  });

  // 5. 회사명 추출
  const companyKeywords = /(\(주\)|㈜|주식회사|유한회사|법인|Inc\.|Corp\.|Co\.,?\s*Ltd\.|LLC|엔터프라이즈|테크|시스템|솔루션|스튜디오|그룹|건설|산업|병원|의원|약국|은행|증권|연구소|센터)/i;
  lines.forEach((line, idx) => {
    if (usedIndices.has(idx)) return;
    if (companyKeywords.test(line) && !result.company) {
      result.company = line;
      usedIndices.add(idx);
    }
  });

  // 6. 직책/부서 추출
  const roleKeywords = /(대표이사|대표|사장|부사장|전무|상무|이사|본부장|실장|팀장|부장|차장|과장|대리|주임|사원|매니저|책임|선임|수석|연구원|교수|원장|소장|센터장|CEO|CTO|CFO|COO|Director|Manager|Lead|Engineer|Designer|파트너)/i;
  lines.forEach((line, idx) => {
    if (usedIndices.has(idx)) return;
    if (roleKeywords.test(line)) {
      // "홍길동 팀장" 처럼 이름과 직책이 한 줄에 같이 있는 경우 분리 시도
      const korNameWithRole = line.match(/^([가-힣]{2,4})\s+(.+)$/);
      if (korNameWithRole && !result.name && roleKeywords.test(korNameWithRole[2])) {
        result.name = korNameWithRole[1];
        result.role = korNameWithRole[2];
        usedIndices.add(idx);
      } else if (!result.role) {
        result.role = line;
        usedIndices.add(idx);
      }
    }
  });

  // 7. 이름 추출 (아직 못 찾았을 때: 한글 2~4자 단독 라인 또는 짧은 영문 이름)
  if (!result.name) {
    for (let idx = 0; idx < lines.length; idx++) {
      if (usedIndices.has(idx)) continue;
      const line = lines[idx];
      const cleanKor = line.replace(/\s+/g, '');
      if (/^[가-힣]{2,4}$/.test(cleanKor)) {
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

  // 회사명을 못 찾았으면 남은 첫 번째 짧은 줄을 회사명 후보로 사용
  if (!result.company) {
    for (let idx = 0; idx < lines.length; idx++) {
      if (usedIndices.has(idx)) continue;
      if (lines[idx].length >= 2 && lines[idx].length <= 28) {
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
