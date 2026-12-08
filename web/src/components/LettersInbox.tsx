import { AtlasIcon } from "@/components/ui/atlas-icon";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import DOMPurify from "dompurify";
import { Sparkles, ThumbsUp, ThumbsDown } from "lucide-react";
import {
  listLetters,
  markLetterRead,
  setLetterFeedback,
  answerLetterQuestion,
  askInLetter,
  generateLetterNow,
  type Letter,
} from "@/api/letters";
import { Button } from "@/components/ui/button";
import { AiReading } from "@/components/AiReading";
import { HelpBubble } from "@/components/HelpBubble";
import { trackEvent, trackOnce } from "@/lib/analytics";
import { toAppLanguage } from "@/lib/language";
import { cleanAiArtifacts } from "@/lib/localContent";
import { Input } from "@/components/ui/input";
import { useAuthUser } from "@/lib/useAuthUser";
import { formatDay } from "@/lib/subscriptionDates";

function LetterCard({ profileId, letter, first }: { profileId: string; letter: Letter; first: boolean }) {
  const { t, i18n } = useTranslation();
  const [questions, setQuestions] = useState(letter.questions ?? []);
  const [feedback, setFeedback] = useState(letter.feedback);
  const [ask, setAsk] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [askErr, setAskErr] = useState<string | null>(null);

  useEffect(() => {
    void markLetterRead(profileId, letter.id).catch(() => {});
    trackOnce(letter.id, "letter_opened");
  }, [profileId, letter.id]);

  async function tap(qid: string, option: string) {
    setQuestions((prev) => prev.map((q) => (q.id === qid ? { ...q, answeredOption: option } : q)));
    await answerLetterQuestion(profileId, letter.id, qid, option).catch(() => {});
  }
  async function fb(v: "resonated" | "missed") {
    setFeedback(v);
    await setLetterFeedback(profileId, letter.id, v).catch(() => {});
  }
  async function submitAsk() {
    const q = ask.trim();
    if (!q) return;
    setAsking(true);
    setAskErr(null);
    trackEvent("ai_reading_requested", { kind: "letter" });
    try {
      const r = await askInLetter(profileId, q, toAppLanguage(i18n.resolvedLanguage));
      setAnswer(r.answer);
      setAsk("");
      window.dispatchEvent(new Event("astroweb:stars-changed"));
    } catch (e) {
      setAskErr((e as Error).message);
    } finally {
      setAsking(false);
    }
  }

  return (
    <article className="atlas-letter space-y-4">
      <p className="atlas-kicker flex items-center gap-3"><span className="atlas-seal"><AtlasIcon name="letter" /></span>{formatDay(letter.generatedAt, i18n.resolvedLanguage ?? i18n.language)}</p>
      <div
        className="atlas-letter-body space-y-3 text-[15px] leading-relaxed text-muted-foreground [&_h3]:mt-1 [&_h3]:font-serif [&_h3]:text-base [&_h3]:text-primary [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_li]:marker:text-primary/70"
        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(letter.html, { USE_PROFILES: { html: true } }) }}
      />

      {questions.length > 0 && (
        <div className="space-y-3 border-t border-border/40 pt-3">
          {questions.map((q, qi) => (
            <div key={q.id} className="space-y-1.5">
              <p className="text-sm text-muted-foreground">{q.text}</p>
              <HelpBubble enabled={first && qi === 0} helpKey="letters.options" actionable label={t("a11y.lettersOptions")}>
                <div className="flex flex-wrap gap-2">
                  {q.options.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => tap(q.id, opt)}
                      className={`rounded-full border px-3 py-1 text-sm transition-colors ${
                        q.answeredOption === opt
                          ? "border-primary bg-primary/20 text-primary"
                          : "border-border/60 text-muted-foreground hover:border-primary hover:text-foreground"
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </HelpBubble>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2 border-t border-border/40 pt-3">
        <div className="flex items-center gap-2">
          <HelpBubble enabled={first} helpKey="letters.ask" actionable label={t("a11y.lettersAskField")} wrapperClassName="flex flex-1">
            <Input
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submitAsk()}
              placeholder={t("letters.askPlaceholder", "Ask about this letter… (✦1)")}
              className="h-9"
            />
          </HelpBubble>
          <HelpBubble helpKey="letters.askButton" actionable label={t("a11y.lettersAsk")}>
            <Button size="sm" onClick={submitAsk} disabled={asking} aria-label={t("a11y.lettersAsk")} className="bg-brass text-[#1a1606] hover:bg-brass/80">
              {asking ? "…" : <Sparkles className="h-4 w-4" />}
            </Button>
          </HelpBubble>
        </div>
        {askErr && <p className="text-xs text-destructive">{askErr}</p>}
        {answer && (
          <div className="rounded-md border border-border/40 bg-background/40 p-3.5 sm:p-4">
            <AiReading text={cleanAiArtifacts(answer)} />
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-border/40 pt-3">
        <HelpBubble enabled={first} helpKey="letters.feedback">
          <span className="text-xs text-muted-foreground">{t("letters.feedback", "Did this resonate?")}</span>
        </HelpBubble>
        <HelpBubble helpKey="letters.thumbUp" actionable label={t("a11y.lettersThumbUp")}>
          <button type="button" onClick={() => fb("resonated")} aria-label={t("a11y.lettersThumbUp")} className={`rounded-md p-1.5 ${feedback === "resonated" ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}><ThumbsUp className="h-4 w-4" /></button>
        </HelpBubble>
        <HelpBubble helpKey="letters.thumbDown" actionable label={t("a11y.lettersThumbDown")}>
          <button type="button" onClick={() => fb("missed")} aria-label={t("a11y.lettersThumbDown")} className={`rounded-md p-1.5 ${feedback === "missed" ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}><ThumbsDown className="h-4 w-4" /></button>
        </HelpBubble>
      </div>
    </article>
  );
}

/** Reusable letters inbox — used standalone (page) and inside the Astrologer tab. */
export default function LettersInbox({ profileId }: { profileId: string }) {
  const { t } = useTranslation();
  const { user, ready: authReady } = useAuthUser();
  const [letters, setLetters] = useState<Letter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needSignIn, setNeedSignIn] = useState(false);
  const [generating, setGenerating] = useState(false);

  async function load() {
    if (!authReady) return;
    if (!user) {
      setNeedSignIn(true);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setLetters(await listLetters(profileId));
      setError(null);
      setNeedSignIn(false);
    } catch (e) {
      const msg = (e as Error).message || "";
      if (msg.includes("unauthenticated") || msg.includes("Sign in")) setNeedSignIn(true);
      else setError(msg);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, authReady, user?.uid]);

  async function generate() {
    setGenerating(true);
    setError(null);
    trackEvent("ai_reading_requested", { kind: "letter" });
    try {
      await generateLetterNow(profileId);
      window.dispatchEvent(new Event("astroweb:stars-changed"));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  }

  // The Astrologer tab already shows AstrologerPanel's sign-in CTA above this
  // inbox; rendering a second identical card here just looks like a duplicate.
  if (needSignIn) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <HelpBubble helpKey="letters.title">
          <h2 className="font-serif text-lg text-primary">{t("letters.title", "Letters from your astrologer")}</h2>
        </HelpBubble>
        <HelpBubble helpKey="letters.generate" actionable label={t("letters.generateSample", "Generate a letter")}>
          <Button size="sm" onClick={generate} disabled={generating} className="bg-primary/20 border border-primary text-primary hover:bg-primary/30">
            {generating ? t("letters.generating", "Writing…") : t("letters.generateSample", "Generate a letter")}
          </Button>
        </HelpBubble>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {loading && <p className="py-8 text-center text-muted-foreground">{t("common.loading", "Loading…")}</p>}
      {!loading && letters.length === 0 && (
        <div className="ds-card p-8 text-center text-muted-foreground">{t("letters.empty", "No letters yet. Generate one to see how your astrologer writes for you.")}</div>
      )}
      {letters.map((l, i) => (
        <LetterCard key={l.id} profileId={profileId} letter={l} first={i === 0} />
      ))}
    </div>
  );
}
