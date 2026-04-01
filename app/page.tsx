"use client";

import { useMemo, useRef, useState } from "react";
import {
  analyzeSmsRisk,
  buildFinalCorrection,
  type RiskAnalysis,
  type RiskLevel,
} from "@/lib/smsRisk";

function levelBadge(level: RiskLevel) {
  switch (level) {
    case "높음":
      return { label: "높음", cls: "bg-rose-50 text-rose-700 ring-rose-200" };
    case "보통":
      return { label: "보통", cls: "bg-amber-50 text-amber-800 ring-amber-200" };
    default:
      return { label: "낮음", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" };
  }
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightedText({ text, terms }: { text: string; terms: string[] }) {
  const normalizedTerms = useMemo(() => {
    const clean = terms.map((t) => t.trim()).filter(Boolean);
    const uniq = Array.from(new Set(clean));
    return uniq.sort((a, b) => b.length - a.length);
  }, [terms]);

  if (!text) return <span className="text-zinc-400">입력된 내용이 없어요.</span>;
  if (normalizedTerms.length === 0) return <span className="whitespace-pre-wrap">{text}</span>;

  const pattern = normalizedTerms.map(escapeRegExp).join("|");
  const re = new RegExp(`(${pattern})`, "g");
  const parts = text.split(re);

  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((p, idx) => {
        const isHit = normalizedTerms.some((t) => t === p);
        if (!isHit) return <span key={idx}>{p}</span>;
        return (
          <mark
            key={idx}
            className="rounded px-1 py-0.5 bg-rose-100 text-rose-900 ring-1 ring-rose-200"
          >
            {p}
          </mark>
        );
      })}
    </span>
  );
}

function Card({
  title,
  children,
  right,
}: {
  title: string;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
      <header className="flex items-start justify-between gap-3">
        <h2 className="text-sm font-semibold tracking-tight text-zinc-900">{title}</h2>
        {right}
      </header>
      <div className="mt-3 text-sm leading-6 text-zinc-800">{children}</div>
    </section>
  );
}

export default function Home() {
  const [input, setInput] = useState("");
  const [submitted, setSubmitted] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const finalRef = useRef<HTMLTextAreaElement | null>(null);

  const analysis: RiskAnalysis = useMemo(() => analyzeSmsRisk(submitted), [submitted]);
  const badge = levelBadge(analysis.level);
  const finalText = useMemo(
    () => buildFinalCorrection(submitted, analysis, { targetScore: 3 }),
    [submitted, analysis]
  );
  const finalAnalysis = useMemo(() => analyzeSmsRisk(finalText), [finalText]);
  const finalBadge = levelBadge(finalAnalysis.level);

  const onSubmit = () => setSubmitted(input);
  const onCopyFinalText = async () => {
    if (!finalText) return;
    try {
      await navigator.clipboard.writeText(finalText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // 일부 환경에서는 clipboard API가 막힐 수 있으니 textarea 선택 기반으로 폴백
      finalRef.current?.focus();
      finalRef.current?.select();
      try {
        document.execCommand("copy");
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      } catch {
        // 아무것도 하지 않음(복사 실패는 사용자가 수동 복사로 처리)
      }
    }
  };

  return (
    <div className="flex-1 bg-zinc-50">
      <main className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
        <header className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">
            SMS 리스크 검수기
          </h1>
        </header>

        <section className="mt-6 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <label className="block text-sm font-semibold text-zinc-900" htmlFor="sms">
            문자 내용
          </label>
          <div className="mt-2">
            <textarea
              id="sms"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="예) [KT] 설치비 무료! 총 혜택 38,000원 추가지원!! ..."
              className="min-h-44 w-full resize-y rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm leading-6 text-zinc-900 shadow-sm outline-none ring-0 placeholder:text-zinc-400 focus:border-zinc-300 focus:ring-4 focus:ring-zinc-100"
            />
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-zinc-500">
              팁: 금액/혜택/약정/설치비/통신사명이 포함되면 점수가 올라갈 수 있어요.
            </div>
            <button
              type="button"
              onClick={onSubmit}
              className="inline-flex items-center justify-center rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-zinc-800 focus:outline-none focus:ring-4 focus:ring-zinc-200"
            >
              검수하기
            </button>
          </div>
        </section>

        <section className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card
            title="1) 종합 위험도 (낮음/보통/높음)"
            right={
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${badge.cls}`}
              >
                {badge.label}
              </span>
            }
          >
            <div className="flex items-center justify-between gap-3">
              <div className="text-zinc-700">
                점수 <span className="font-semibold text-zinc-900">{analysis.score}</span>
              </div>
              <div className="text-xs text-zinc-500">기준: 0–3 낮음 / 4–6 보통 / 7+ 높음</div>
            </div>
          </Card>

          <Card title="2) 카테고리별 점수 breakdown">
            <div className="space-y-3">
              {analysis.categoryBreakdown.map((c) => (
                <div key={c.id} className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="font-semibold text-zinc-900">{c.title}</div>
                    <div className="text-xs font-semibold text-zinc-700">+{c.points}점</div>
                  </div>
                  <div className="mt-2 text-xs text-zinc-600">
                    매칭:{" "}
                    <span className="font-medium text-zinc-800">
                      {c.matches.length ? (
                        <HighlightedText text={c.matches.join(", ")} terms={analysis.highlightTerms} />
                      ) : (
                        "없음"
                      )}
                    </span>
                  </div>
                  <div className="mt-2 text-xs leading-5 text-zinc-600">
                    <HighlightedText text={c.reason} terms={analysis.highlightTerms} />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card title="3) 위험 사유 설명">
            <p className="text-zinc-700">{analysis.explanation}</p>
            <div className="mt-3 rounded-xl border border-zinc-200 bg-white p-3">
              <div className="text-xs font-semibold text-zinc-900">문구 하이라이트</div>
              <div className="mt-2 text-sm leading-6 text-zinc-800">
                <HighlightedText text={analysis.input} terms={analysis.highlightTerms} />
              </div>
            </div>
            {analysis.findings.length > 0 ? (
              <ul className="mt-3 list-disc pl-5 text-sm text-zinc-700">
                {analysis.findings.map((f) => (
                  <li key={f.id}>
                    <span className="font-semibold text-zinc-900">{f.title}</span>{" "}
                    <span className="text-zinc-700">(+{f.points}점)</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-zinc-600">
                점수가 부여된 카테고리가 없어서 위험도는 낮음으로 평가됐어요.
              </p>
            )}
          </Card>

          <Card title="4) 수정 제안 문구 3개">
            <ol className="space-y-2">
              {analysis.suggestions.slice(0, 3).map((s, idx) => (
                <li key={idx} className="rounded-xl border border-zinc-200 bg-white p-3">
                  <div className="text-xs font-semibold text-zinc-500">제안 {idx + 1}</div>
                  <div className="mt-1 text-sm text-zinc-900">
                    <HighlightedText text={s} terms={analysis.highlightTerms} />
                  </div>
                </li>
              ))}
            </ol>
          </Card>

          <Card title="5) 최종 수정안 텍스트">
            <div className="text-xs text-zinc-500">
              원문을 빠뜨리지 않는 선에서, 재검수 점수가 낮아질 때까지 단계적으로 완화한 최종 초안이에요.
            </div>
            <div className="mt-3">
              <textarea
                ref={finalRef}
                readOnly
                value={finalText}
                placeholder="문자 내용을 입력하고 [검수하기]를 누르면 최종 수정안이 생성됩니다."
                className="min-h-40 w-full resize-y rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm leading-6 text-zinc-900 shadow-sm outline-none ring-0 placeholder:text-zinc-400"
              />
            </div>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={onCopyFinalText}
                disabled={!finalText}
                className="inline-flex items-center justify-center rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white shadow-sm disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:text-zinc-600 hover:bg-zinc-800 focus:outline-none focus:ring-4 focus:ring-zinc-200"
              >
                {copied ? "복사됨" : "최종안 복사"}
              </button>
              <div className="flex items-center justify-between gap-3 text-xs text-zinc-600 sm:justify-end">
                <div className="text-zinc-500">최종안 재검수</div>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${finalBadge.cls}`}
                >
                  {finalBadge.label}
                </span>
                <div className="tabular-nums text-zinc-700">
                  점수 <span className="font-semibold text-zinc-900">{finalAnalysis.score}</span>
                </div>
              </div>
            </div>
            {finalText && finalAnalysis.level === "높음" ? (
              <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                현재 규칙 기준으로는 최종안이 아직 &quot;높음&quot;이에요. 금액/통신사/조건 표현이 많은 경우,
                추가 완화가 필요할 수 있습니다.
              </div>
            ) : null}
          </Card>
        </section>

        <footer className="mt-8 text-xs leading-5 text-zinc-500">
          이 도구는 내부 규칙 기반의 1차 검수용이며, 실제 정책/법무 기준은 별도 확인이 필요합니다.
        </footer>
      </main>
    </div>
  );
}
