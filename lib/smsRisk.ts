export type RiskLevel = "낮음" | "보통" | "높음";

export type RiskFinding = {
  id: string;
  title: string;
  points: number;
  matches: string[];
  reason: string;
  highlightTerms: string[];
};

export type RiskAnalysis = {
  input: string;
  score: number;
  level: RiskLevel;
  findings: RiskFinding[];
  categoryBreakdown: RiskFinding[];
  explanation: string;
  suggestions: string[];
  highlightTerms: string[];
};

// ===== 점수 기반(카테고리 합산) 규칙 =====
// 1) 금전/혜택: 특정 단어 또는 "숫자+원" 발견 시 +4
const MONEY_BENEFIT_TERMS = ["사은품", "혜택", "지원", "총", "무료"] as const;
const AMOUNT_WON_REGEX = /(\d{1,3}(?:,\d{3})+|\d+)\s*원/g;

// 2) 상업 구조: 아래 단어가 3개 이상 동시에 등장 시 +3
const COMMERCIAL_TERMS = ["인터넷", "약정", "요금", "설치비", "결합"] as const;

// 3) 행동 유도(CTA): 아래 문구 발견 시 +2
const CTA_TERMS = ["꼭", "하세요", "하시면 됩니다", "요청"] as const;

// 4) 숫자 밀도: 숫자 토큰 5개 이상 +2
const NUMBER_TOKEN_REGEX = /\d+/g;

function countExclamation(text: string) {
  let count = 0;
  for (const ch of text) {
    if (ch === "!" || ch === "！") count += 1;
  }
  return count;
}

function uniq<T>(arr: T[]) {
  return Array.from(new Set(arr));
}

function riskLevelFromScore(score: number): RiskLevel {
  if (score >= 7) return "높음";
  if (score >= 4) return "보통";
  return "낮음";
}

function safeMatchAll(text: string, regex: RegExp): string[] {
  const matches: string[] = [];
  const r = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  let m: RegExpExecArray | null;
  while ((m = r.exec(text)) !== null) {
    matches.push(m[0]);
  }
  return matches;
}

function replaceAllExact(text: string, from: string, to: string) {
  return text.split(from).join(to);
}

const KEYWORD_REPLACEMENTS: Record<string, string> = {
  사은품: "제공",
  총: "합산",
  혜택: "안내",
  지원: "안내",
  무료: "비용 안내",
};

type CategoryId = "money_benefit" | "commercial_structure" | "cta" | "number_density" | "emphasis";

function pickHighestCategory(analysis: RiskAnalysis): CategoryId | null {
  if (!analysis.categoryBreakdown.length) return null;
  const priority: CategoryId[] = [
    "money_benefit",
    "commercial_structure",
    "cta",
    "number_density",
    "emphasis",
  ];
  const best = analysis.categoryBreakdown.reduce(
    (currentBest, f) => {
      const nextId = f.id as CategoryId;
      const currPoints = currentBest.points;
      const nextPoints = f.points;
      if (nextPoints > currPoints) {
        return { points: nextPoints, id: nextId };
      }
      if (nextPoints < currPoints) return currentBest;
      // 점수가 같으면 우선순위가 앞인 항목 선택
      const currRank = priority.indexOf(currentBest.id);
      const nextRank = priority.indexOf(nextId);
      return nextRank < currRank ? { points: nextPoints, id: nextId } : currentBest;
    },
    { points: -1, id: "money_benefit" as CategoryId }
  );
  return best.id ?? null;
}

/**
 * 원문을 "최소 치환"해서 최종 수정안 텍스트를 생성합니다.
 * - 키워드는 가장 위험도가 높은 항목 1종만 대체
 * - 숫자는 금액 패턴이 가장 위험도가 높을 때에만 쉼표/원 제거
 * - 나머지는 가급적 보존
 */
export type FinalCorrectionOptions = {
  /**
   * 목표 점수. 기본값 3이면 "높음(4+)"을 피하도록 유도합니다.
   * (사용자가 "5 이하"를 원해도, UI 상 레벨 기준을 고려해 더 보수적으로 낮추는 편이 안전합니다.)
   */
  targetScore?: number;
  maxPasses?: number;
};

function normalizeCarriers(text: string) {
  return text
    .replace(/\bLG\b/gi, "엘지")
    .replace(/\bSK\b/gi, "에스케이")
    .replace(/\bKT\b/gi, "케이티");
}

function softenCarrierTerms(text: string) {
  // 의미를 유지하면서 탐지 키워드만 완화
  return text
    .replaceAll("요금", "월 이용료")
    .replaceAll("설치비", "설치 비용")
    .replaceAll("약정", "계약");
}

function softenKeywords(text: string) {
  let out = text;
  for (const k of MONEY_BENEFIT_TERMS) {
    if (out.includes(k)) {
      out = replaceAllExact(out, k, KEYWORD_REPLACEMENTS[k] ?? k);
    }
  }
  return out;
}

function normalizeMoneyNotation(text: string) {
  // 숫자 값은 유지하되, 1,000단위 쉼표로 읽기 쉽게 보정
  // (주의) "원"을 붙이면 카테고리 1(금액 패턴: 숫자+원) 트리거가 다시 생길 수 있어 기본은 제외합니다.
  const formatNumber = (digitsLike: string) => {
    const digitsOnly = String(digitsLike).replace(/,/g, "");
    const n = Number(digitsOnly);
    if (!Number.isFinite(n)) return `${digitsLike}`;
    return `${n.toLocaleString("ko-KR")}`;
  };

  // 원문에 '원'이 있는 경우도 "원"은 제거하고 쉼표만 유지/보정
  return text.replace(AMOUNT_WON_REGEX, (_match, amountDigits: string) => formatNumber(amountDigits));
}

function softenExclamations(text: string) {
  return text.replace(/[!！]{2,}/g, "!");
}

function ensureMoneyCommaNoWonForCommonMoneyLines(text: string) {
  // 원문을 삭제하지 않고, 금액으로 쓰이는 숫자 표기만 "쉼표"로 보정하고 '원'은 제거
  const moneyLineSignals = ["요금", "설치비", "사은품", "혜택", "지원", "총", "합산"] as const;
  const formatNumber = (digitsLike: string) => {
    const digitsOnly = String(digitsLike).replace(/,/g, "");
    const n = Number(digitsOnly);
    if (!Number.isFinite(n)) return `${digitsLike}`;
    return `${n.toLocaleString("ko-KR")}`;
  };

  const lines = text.split(/\r?\n/);
  const out = lines.map((line) => {
    const shouldFormat = moneyLineSignals.some((s) => line.includes(s));
    if (!shouldFormat) return line;

    return line.replace(/\b(\d{1,3}(?:,\d{3})+|\d{4,})\b/g, (m, digitsLike: string, offset: number) => {
      const after = line.slice(offset + m.length);
      // 이미 '원/만원/천원...' 단위가 붙은 경우: 단위는 유지하되 숫자 쉼표만 보정
      if (/^\s*(원|만원|천원|백원)/.test(after)) {
        const digitsOnly = String(digitsLike).replace(/,/g, "");
        const n = Number(digitsOnly);
        if (!Number.isFinite(n)) return digitsLike;
        return n.toLocaleString("ko-KR");
      }
      // 속도/기간/횟수 등 단위는 금액이 아니므로 제외
      if (/^\s*(Mbps|mbps|년|개월|회|%)/.test(after)) return m;
      return formatNumber(digitsLike);
    });
  });
  // 줄 전체에서 '원' 문자를 제거(숫자 값은 유지, "원"만 제거)
  return out.join("\n").replaceAll("원", "");
}

export function buildFinalCorrection(
  inputRaw: string,
  analysis: RiskAnalysis,
  options: FinalCorrectionOptions = {}
): string {
  const input = inputRaw.trim();
  if (!input) return "";

  const targetScore = options.targetScore ?? 3;
  const maxPasses = options.maxPasses ?? 6;

  // 입력 내용을 빠뜨리지 않기 위해 "삭제"가 아니라 "치환/표기 완화"만 수행
  let text = analysis.input;

  for (let pass = 0; pass < maxPasses; pass += 1) {
    const curr = analyzeSmsRisk(text);
    if (curr.score <= targetScore) break;

    // 가장 큰 리스크부터 순서대로 완화 (여러 패스를 통해 단계적으로 점수 하락 유도)
    const highest = pickHighestCategory(curr);
    if (!highest) break;

    switch (highest) {
      case "money_benefit":
        text = softenKeywords(text);
        text = normalizeMoneyNotation(text);
        break;
      case "commercial_structure":
        // 3개 이상 동시 등장 조건이므로, 의미를 해치지 않는 범위에서 표기 완화
        text = normalizeCarriers(text);
        text = softenCarrierTerms(text);
        break;
      case "cta":
        // 삭제 없이 "중립 표현"으로 치환
        text = text
          .replaceAll("꼭", "가능하면")
          .replaceAll("하세요", "부탁드립니다")
          .replaceAll("하시면 됩니다", "진행하실 수 있습니다")
          .replaceAll("요청", "문의");
        break;
      case "number_density":
        // 숫자 자체는 바꾸면 안 되므로 직접 낮출 수 없음. 금액 표기(원)만 완화.
        text = normalizeMoneyNotation(text);
        break;
      case "emphasis":
        text = softenExclamations(text);
        break;
      default:
        break;
    }
  }

  // 최종 출력은 금액 표기가 읽기 쉽도록(쉼표), 다만 '원'은 제거해 점수 트리거를 줄입니다.
  return ensureMoneyCommaNoWonForCommonMoneyLines(text);
}

export function analyzeSmsRisk(inputRaw: string): RiskAnalysis {
  const input = inputRaw.trim();
  const categoryBreakdown: RiskFinding[] = [];

  if (!input) {
    return {
      input,
      score: 0,
      level: "낮음",
      findings: [],
      categoryBreakdown: [],
      explanation: "문자 내용을 입력하면 규칙 기반으로 위험도를 판정해요.",
      suggestions: [
        "문자 내용을 붙여넣은 뒤 [검수하기]를 눌러 주세요.",
        "가격/혜택/약정 등 조건이 있다면 함께 넣어 주세요.",
        "공식 안내 문구(발신자/문의처/정책 링크)를 포함하면 신뢰도가 올라가요.",
      ],
      highlightTerms: [],
    };
  }

  // 1) 금전/혜택 (+4)
  const moneyTermsHit = MONEY_BENEFIT_TERMS.filter((t) => input.includes(t));
  const wonAmounts = uniq(safeMatchAll(input, AMOUNT_WON_REGEX));
  const moneyMatches = uniq([...moneyTermsHit, ...wonAmounts]);
  categoryBreakdown.push({
    id: "money_benefit",
    title: "1) 금전/혜택",
    points: moneyMatches.length > 0 ? 4 : 0,
    matches: moneyMatches,
    reason:
      moneyMatches.length > 0
        ? `금전/혜택 표현 또는 금액(원) 표기가 발견되어 +4점이 부여됩니다.`
        : "금전/혜택 키워드 및 금액(원) 표기가 발견되지 않아 점수는 부여되지 않았습니다.",
    highlightTerms: moneyMatches,
  });

  // 2) 상업 구조 (3개 이상 동시 등장 시 +3)
  const commercialHit = uniq(COMMERCIAL_TERMS.filter((t) => input.includes(t)));
  categoryBreakdown.push({
    id: "commercial_structure",
    title: "2) 상업 구조",
    points: commercialHit.length >= 3 ? 3 : 0,
    matches: commercialHit,
    reason:
      commercialHit.length >= 3
        ? `상업 구조 관련 단어가 ${commercialHit.length}개 이상 동시에 등장하여 +3점이 부여됩니다.`
        : `상업 구조 관련 단어가 ${commercialHit.length}개로 3개 이상 조건을 충족하지 않아 점수는 부여되지 않았습니다.`,
    highlightTerms: commercialHit,
  });

  // 3) 행동 유도(CTA) (+2)
  const ctaHit = uniq(CTA_TERMS.filter((t) => input.includes(t)));
  categoryBreakdown.push({
    id: "cta",
    title: "3) 행동 유도(CTA)",
    points: ctaHit.length > 0 ? 2 : 0,
    matches: ctaHit,
    reason:
      ctaHit.length > 0
        ? `행동 유도 문구가 발견되어 +2점이 부여됩니다.`
        : "행동 유도 문구가 발견되지 않아 점수는 부여되지 않았습니다.",
    highlightTerms: ctaHit,
  });

  // 4) 숫자 밀도 (숫자 5개 이상이면 +2)
  const numberTokens = safeMatchAll(input, NUMBER_TOKEN_REGEX);
  categoryBreakdown.push({
    id: "number_density",
    title: "4) 숫자 밀도",
    points: numberTokens.length >= 5 ? 2 : 0,
    matches: [`숫자 토큰 ${numberTokens.length}개`],
    reason:
      numberTokens.length >= 5
        ? `숫자 토큰이 ${numberTokens.length}개로 5개 이상이어서 +2점이 부여됩니다.`
        : `숫자 토큰이 ${numberTokens.length}개로 5개 이상 기준을 충족하지 않아 점수는 부여되지 않았습니다.`,
    highlightTerms: [],
  });

  // 5) 강조 표현 (!!, !!!) (+1)
  const emphasisHit = /[!！]{2,}/.test(input);
  categoryBreakdown.push({
    id: "emphasis",
    title: "5) 강조 표현",
    points: emphasisHit ? 1 : 0,
    matches: emphasisHit ? ["!! 이상"] : [],
    reason: emphasisHit ? "연속 느낌표(!!/!!!)가 발견되어 +1점이 부여됩니다." : "강조 표현이 발견되지 않았습니다.",
    highlightTerms: emphasisHit ? ["!!", "!!!", "!", "！"] : [],
  });

  const score = categoryBreakdown.reduce((sum, f) => sum + f.points, 0);
  const level = riskLevelFromScore(score);
  const highlightTerms = uniq(categoryBreakdown.flatMap((f) => f.highlightTerms)).filter(Boolean);

  const explanationParts = [
    `총점 ${score}점으로 종합 위험도는 "${level}"입니다.`,
    `카테고리 점수 합산 방식으로 평가되며, 점수가 부여된 카테고리만 총점에 반영됩니다.`,
  ];
  const explanation = explanationParts.join(" ");

  const suggestionPool: string[] = [];
  const money = categoryBreakdown.find((c) => c.id === "money_benefit");
  const commercial = categoryBreakdown.find((c) => c.id === "commercial_structure");
  const cta = categoryBreakdown.find((c) => c.id === "cta");
  const number = categoryBreakdown.find((c) => c.id === "number_density");
  const emphasis = categoryBreakdown.find((c) => c.id === "emphasis");

  if (money?.points) {
    suggestionPool.push(`금전/혜택 표현(${money.matches.slice(0, 8).join(", ")})을 중립 표현으로 완화해 주세요.`);
  }
  if (commercial?.points) {
    suggestionPool.push(
      `상업 구조 단어(${commercial.matches.join(", ")})가 한 문구에 3개 이상 모이면 점수가 올라가니, 안내 톤을 유지하며 문장 구조를 정리해 주세요.`
    );
  }
  if (cta?.points) {
    suggestionPool.push(`행동 유도 문구(${cta.matches.join(", ")})는 완화해 중립적으로 바꿔 주세요.`);
  }
  if (number?.points) {
    suggestionPool.push("숫자가 많으면 점수가 올라가요. 꼭 필요한 정보만 남기고 표현을 정리해 주세요.");
  }
  if (emphasis?.points) {
    suggestionPool.push("연속 느낌표(!!/!!!)는 1개로 줄여 주세요.");
  }
  if (suggestionPool.length === 0) {
    suggestionPool.push(
      "현재 규칙 기준 위험도는 낮지만, 발신 주체와 문의처를 명확히 적으면 오해 가능성을 더 줄일 수 있어요."
    );
  }

  const suggestions = uniq(suggestionPool).slice(0, 3);
  while (suggestions.length < 3) {
    suggestions.push("표현을 간결하게 정리하고, 불필요한 강조/조건 나열을 줄여 주세요.");
  }

  const findings = categoryBreakdown.filter((c) => c.points > 0);

  return {
    input,
    score,
    level,
    findings,
    categoryBreakdown,
    explanation,
    suggestions,
    highlightTerms,
  };
}

