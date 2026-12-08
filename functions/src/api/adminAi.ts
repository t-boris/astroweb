import fs from "fs";
import path from "path";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { assertAdmin } from "../services/adminAuth";
import { computeNatalChart } from "../astro/chart";
import { getProfileById } from "../services/profile";
import { getDossierSummaryText } from "../services/dossier";
import { loadLetterContext, prepareLetterInputs, runLetterAnalysis } from "../services/letterEngine";
import {
  buildChartImageReadingPrompt,
  buildChartPortraitPrompt,
  buildDeepInterpretationPrompt,
  buildFactExtractionPrompt,
  buildForecastPrompt,
  buildJournalQuestionPrompt,
  buildLetterAnalysisPrompt,
  buildLetterGenerationPrompt,
  buildNewsDigestPrompt,
  buildOraclePrompt,
  buildPeriodHoroscopePrompt,
  buildPremiumPdfNarrativeSectionPrompt,
  buildRelationshipPrompt,
  normalizeLanguage,
  type PremiumPdfNarrativeSection,
  type SupportedLanguage,
} from "../services/prompts";
import { describeRecoveredBirth } from "../services/chartReading";
import {
  currentCalendarMonthPeriod,
  currentCalendarYearPeriod,
  threeMonthPeriod,
  todayUtcIso,
} from "../services/directServices";
import { computePeriodTransits } from "../services/transits";
import type { GenerationPrompt } from "../services/ai/generate";
import { AI_SECRETS, providerConfigured } from "../services/ai/keys";
import {
  ADMIN_MAX_OUTPUT_TOKENS,
  ADMIN_MIN_OUTPUT_TOKENS,
  allKnownModels,
  findModel,
  priceOn,
  type AiProvider,
} from "../services/ai/models";
import {
  discoverLiveModels,
  loadPersistedDiscoveredModels,
  persistDiscoveredModel,
} from "../services/ai/discovery";
import { runTask } from "../services/ai/run";
import {
  ALL_TASK_IDS,
  loadTaskSettings,
  MAX_PROMPT_LENGTH,
  mergeTaskSettings,
  minimalOverride,
  readStoredTaskSettings,
  resetTaskOverride,
  saveTaskOverride,
  textsFor,
  validateOverride,
  type EffectiveTaskSettings,
  type StoredTaskSettings,
  type TaskOverride,
} from "../services/ai/settings";
import { AI_TASKS, isAiTaskId, taskSpec, type AiTaskId, type TextLanguage } from "../services/ai/tasks";

/**
 * Admin AI settings (REQ-001..005, REQ-009): which model each AI task uses, its
 * limits and prompts, and a test run of unsaved settings. Every callable runs
 * the admin check first; prompts and settings are returned to the admin only.
 * The provider keys are bound only to tell whether each provider is configured;
 * no key value ever leaves the server (REQ-012).
 */

const PROVIDERS: AiProvider[] = ["anthropic", "openai", "gemini"];
const PDF_SECTIONS: PremiumPdfNarrativeSection[] = ["planets", "houses", "aspects", "portrait"];

function requireTaskId(value: unknown): AiTaskId {
  if (!isAiTaskId(value)) throw new HttpsError("invalid-argument", "Unknown AI task");
  return value;
}

/** Keep only the known fields of an override sent by the client, with their expected types. */
function parseOverride(raw: unknown): TaskOverride {
  if (!raw || typeof raw !== "object") return {};
  const input = raw as Record<string, unknown>;
  const override: TaskOverride = {};
  if (typeof input.model === "string") override.model = input.model;
  if (input.maxOutputTokens !== undefined) override.maxOutputTokens = input.maxOutputTokens as number;
  if (input.temperature !== undefined) override.temperature = input.temperature as number | null;
  if (input.texts && typeof input.texts === "object") {
    const texts: NonNullable<TaskOverride["texts"]> = {};
    for (const [language, parts] of Object.entries(input.texts as Record<string, unknown>)) {
      if (!parts || typeof parts !== "object") continue;
      const clean: Record<string, string> = {};
      for (const [key, text] of Object.entries(parts as Record<string, unknown>)) {
        clean[key] = typeof text === "string" ? text : "";
      }
      texts[language as TextLanguage] = clean;
    }
    override.texts = texts;
  }
  return override;
}

function requireValid(taskId: AiTaskId, override: TaskOverride): void {
  const problems = validateOverride(taskId, override, { requireProviderKey: true });
  if (problems.length) {
    throw new HttpsError("invalid-argument", problems.join("\n"), { problems });
  }
}

function taskView(taskId: AiTaskId, stored: StoredTaskSettings | null) {
  const task = taskSpec(taskId);
  const effective = mergeTaskSettings(taskId, stored);
  const override = stored ? minimalOverride(taskId, stored) : {};
  return {
    id: task.id,
    label: task.label,
    description: task.description,
    languages: task.languages,
    parts: task.parts,
    testInputs: task.testInputs,
    needsWebSearch: Boolean(task.generation.webSearch),
    needsVision: Boolean(task.generation.readsImages),
    defaults: task.defaults,
    override,
    effective: {
      model: effective.model,
      maxOutputTokens: effective.maxOutputTokens,
      temperature: effective.temperature,
      texts: effective.texts,
      version: effective.version,
    },
    updatedAt: stored?.updatedAt ?? null,
    updatedBy: stored?.updatedBy ?? null,
  };
}

function modelsView() {
  const today = new Date();
  return allKnownModels().map((model) => {
    const price = priceOn(model, today);
    const next = model.prices.find((p) => p.from > today.toISOString().slice(0, 10));
    return {
      id: model.id,
      provider: model.provider,
      label: model.label,
      inputPerMTok: price ? price.inputPerMTok : null,
      outputPerMTok: price ? price.outputPerMTok : null,
      nextPrice: next ?? null,
      maxOutputTokens: Math.min(ADMIN_MAX_OUTPUT_TOKENS, model.maxOutputTokens),
      temperature: model.temperature,
      webSearch: model.webSearch,
      vision: model.vision,
      available: providerConfigured(model.provider),
      ...(model.live ? { live: true } : {}),
    };
  });
}

async function ensureModelLoaded(modelId: string | undefined): Promise<void> {
  if (!modelId || findModel(modelId)) return;
  await loadPersistedDiscoveredModels(true);
  if (!findModel(modelId)) {
    await discoverLiveModels();
  }
}

export const adminGetAiSettings = onCall({ secrets: AI_SECRETS }, async (request) => {
  assertAdmin(request);
  // Load persisted live models + query configured providers for any newly released models.
  await Promise.all([loadPersistedDiscoveredModels(true), discoverLiveModels()]);
  // Read the store directly (not the 60 s cache), so the admin sees what is saved.
  const stored = await Promise.all(ALL_TASK_IDS.map((id) => readStoredTaskSettings(id)));
  return {
    providers: Object.fromEntries(PROVIDERS.map((p) => [p, providerConfigured(p)])),
    models: modelsView(),
    limits: {
      minOutputTokens: ADMIN_MIN_OUTPUT_TOKENS,
      maxOutputTokens: ADMIN_MAX_OUTPUT_TOKENS,
      maxPromptLength: MAX_PROMPT_LENGTH,
    },
    tasks: AI_TASKS.map((task, index) => taskView(task.id, stored[index])),
  };
});

export const adminSaveAiSettings = onCall({ secrets: AI_SECRETS }, async (request) => {
  const admin = assertAdmin(request);
  const taskId = requireTaskId(request.data?.taskId);
  const override = parseOverride(request.data?.override);
  await ensureModelLoaded(override.model);
  requireValid(taskId, override);
  const chosenModel = override.model ? findModel(override.model) : undefined;
  if (chosenModel?.live) {
    await persistDiscoveredModel(chosenModel);
  }
  await saveTaskOverride(taskId, override, admin);
  logger.info("AI settings saved", { taskId, by: admin });
  return { task: taskView(taskId, await readStoredTaskSettings(taskId)) };
});

export const adminResetAiSettings = onCall({ secrets: AI_SECRETS }, async (request) => {
  const admin = assertAdmin(request);
  const taskId = requireTaskId(request.data?.taskId);
  await resetTaskOverride(taskId);
  logger.info("AI settings reset to defaults", { taskId, by: admin });
  return { task: taskView(taskId, null) };
});

// ---- Test run (REQ-009) ---------------------------------------------------------

interface TestInputs {
  question?: string;
  topic?: string;
  baseInterpretation?: string;
  partnerProfileId?: string;
  section?: string;
}

function requiredInput(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim()) throw new HttpsError("invalid-argument", `${name} is required`);
  return value.trim().slice(0, maxLength);
}

/** The profile's natal chart, computed without storing it (a test run writes nothing). */
async function chartOf(profileId: string) {
  const profile = await getProfileById(profileId);
  if (!profile) throw new HttpsError("not-found", "Profile not found");
  const chart = computeNatalChart({
    birthDate: profile.birthDate,
    birthTime: profile.birthTime,
    timeUnknown: profile.timeUnknown,
    lat: profile.lat,
    lng: profile.lng,
    timezone: profile.timezone,
    houseSystem: "koch",
  });
  return { profile, chart };
}

interface PreparedTest {
  prompt: GenerationPrompt;
  /** What the passes run to prepare the prompt cost (letter analysis, news digest). */
  preparationCostUsd: number;
}

/**
 * Build the prompt a task would send for this profile, from read-only data:
 * nothing is charged, cached or written to the person's content.
 */
async function prepareTest(
  settings: EffectiveTaskSettings,
  profileId: string,
  language: SupportedLanguage,
  inputs: TestInputs,
): Promise<PreparedTest> {
  const prompt = (value: GenerationPrompt, preparationCostUsd = 0): PreparedTest => ({ prompt: value, preparationCostUsd });
  const texts = textsFor(settings, language);
  switch (settings.taskId) {
    case "oracle":
    case "oracleLetter": {
      const { profile, chart } = await chartOf(profileId);
      const dossierSummary = await getDossierSummaryText(profileId).catch(() => "");
      const question = requiredInput(inputs.question, "question", 1000);
      const period = threeMonthPeriod(todayUtcIso());
      const transits =
        settings.taskId === "oracle"
          ? computePeriodTransits(
              chart,
              { lat: profile.lat, lng: profile.lng, timezone: profile.timezone || "UTC" },
              period.periodStart,
              period.periodEnd,
              3,
            )
          : undefined;
      return prompt(
        buildOraclePrompt({
          chart,
          question,
          language,
          dossierSummary,
          taskId: settings.taskId,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          transits,
          texts,
        }),
      );
    }
    case "compatibility": {
      const partnerProfileId = requiredInput(inputs.partnerProfileId, "partnerProfileId", 200);
      const [a, b] = await Promise.all([chartOf(profileId), chartOf(partnerProfileId)]);
      const period = threeMonthPeriod(todayUtcIso());
      const transits = computePeriodTransits(
        a.chart,
        { lat: a.profile.lat, lng: a.profile.lng, timezone: a.profile.timezone || "UTC" },
        period.periodStart,
        period.periodEnd,
        3,
      );
      return prompt(
        buildRelationshipPrompt({
          chartA: a.chart,
          chartB: b.chart,
          personAName: a.profile.name,
          personBName: b.profile.name,
          language,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          transits,
          texts,
        }),
      );
    }
    case "deepen": {
      const { chart } = await chartOf(profileId);
      return prompt(
        buildDeepInterpretationPrompt({
          chart,
          focusTopic: requiredInput(inputs.topic, "topic", 200),
          baseInterpretation: requiredInput(inputs.baseInterpretation, "baseInterpretation", 2000),
          language,
          texts,
        }),
      );
    }
    case "forecast": {
      const { chart } = await chartOf(profileId);
      return prompt(buildForecastPrompt({ chart, today: todayUtcIso(), language, texts }));
    }
    case "monthlyHoroscope":
    case "yearlyHoroscope": {
      const { profile, chart } = await chartOf(profileId);
      const today = todayUtcIso();
      const period =
        settings.taskId === "yearlyHoroscope"
          ? currentCalendarYearPeriod(today)
          : currentCalendarMonthPeriod(today);
      const transits = computePeriodTransits(
        chart,
        { lat: profile.lat, lng: profile.lng, timezone: profile.timezone || "UTC" },
        period.periodStart,
        period.periodEnd,
        settings.taskId === "yearlyHoroscope" ? 4 : 3,
      );
      return prompt(
        buildPeriodHoroscopePrompt({
          periodType: period.periodType,
          chart,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          today,
          language,
          transits,
          texts,
        }),
      );
    }
    case "premiumPdf": {
      const section = inputs.section as PremiumPdfNarrativeSection;
      if (!PDF_SECTIONS.includes(section)) throw new HttpsError("invalid-argument", "section is required");
      const { profile, chart } = await chartOf(profileId);
      return prompt(buildPremiumPdfNarrativeSectionPrompt({ profile, chart, language, sections: [], section, isRelocated: false, texts }));
    }
    case "letterAnalysis": {
      const letterInputs = await prepareLetterInputs(profileId, { dryRun: true });
      return prompt(
        buildLetterAnalysisPrompt({ ...letterInputs.analysis, texts: textsFor(settings, letterInputs.lang) }),
        letterInputs.digestCostUsd,
      );
    }
    case "letterWriting": {
      // The writer needs a brief: the analysis pass runs first with its saved settings.
      const letterInputs = await prepareLetterInputs(profileId, { dryRun: true });
      const { brief, result } = await runLetterAnalysis(letterInputs, await loadTaskSettings("letterAnalysis"));
      return prompt(
        buildLetterGenerationPrompt({
          astrologerName: letterInputs.astrologerName,
          language: letterInputs.lang,
          addressForm: letterInputs.addressForm,
          brief,
          texts: textsFor(settings, letterInputs.lang),
        }),
        letterInputs.digestCostUsd + result.costUsd,
      );
    }
    case "newsDigest": {
      const { dossier, lang, residence } = await loadLetterContext(profileId, { dryRun: true });
      return prompt(
        buildNewsDigestPrompt({
          interestTags: dossier.interests,
          residence: residence.place,
          language: lang,
          date: new Date().toISOString().slice(0, 10),
          texts: textsFor(settings, lang),
        }),
      );
    }
    case "factExtraction":
      return prompt(buildFactExtractionPrompt({ text: requiredInput(inputs.question, "question", 2000), texts }));
    case "chartImageReading":
      // A bundled Astro-Seek chart with a known answer (30 Mar 2002, 03:30, Cape Town): nobody's upload is used.
      return prompt(buildChartImageReadingPrompt({ image: sampleChartImage(), texts }));
    case "chartPortrait": {
      const { profile, chart } = await chartOf(profileId);
      const known = !profile.timeUnknown && Boolean(profile.birthTime);
      const birth = describeRecoveredBirth(
        {
          birthDate: profile.birthDate,
          birthTime: known ? (profile.birthTime as string) : null,
          lat: known ? profile.lat : null,
          lng: known ? profile.lng : null,
          timeAccuracyMinutes: null,
          placeAccuracyKm: null,
        },
        profile.birthPlace ?? null,
        language,
      );
      return prompt(buildChartPortraitPrompt({ chart, birth, language, texts }));
    }
    case "journalQuestion":
      // The "question" input stands for the journal note; nothing of the profile goes into this prompt.
      return prompt(buildJournalQuestionPrompt({ note: requiredInput(inputs.question, "question", 2000), language, texts }));
  }
}

/** The sample chart picture of the chartImageReading test run (functions/assets/samples). */
function sampleChartImage() {
  const file = path.resolve(__dirname, "../../assets/samples/chart-sample-astro-seek.webp");
  return { mediaType: "image/webp" as const, data: fs.readFileSync(file).toString("base64") };
}

export const adminTestAiTask = onCall({ secrets: AI_SECRETS, timeoutSeconds: 300 }, async (request) => {
  const admin = assertAdmin(request);
  const taskId = requireTaskId(request.data?.taskId);
  const override = parseOverride(request.data?.override);
  await ensureModelLoaded(override.model);
  requireValid(taskId, override);
  const profileId = requiredInput(request.data?.profileId, "profileId", 200);
  const language = normalizeLanguage(request.data?.language);
  const inputs = (request.data?.inputs ?? {}) as TestInputs;

  // The unsaved settings: the editor sends the complete override it shows.
  const settings = mergeTaskSettings(taskId, override);
  let prepared: PreparedTest;
  try {
    prepared = await prepareTest(settings, profileId, language, inputs);
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    logger.warn("AI test run could not build the prompt", { taskId, by: admin, error: (error as Error).message });
    throw new HttpsError("internal", `Could not prepare the test: ${(error as Error).message}`);
  }
  const { prompt, preparationCostUsd } = prepared;
  const started = Date.now();
  try {
    const result = await runTask(settings, prompt);
    logger.info("AI test run", { taskId, by: admin, model: result.model, costUsd: result.costUsd, preparationCostUsd });
    return {
      text: result.text,
      model: result.model,
      provider: result.provider,
      usage: result.usage,
      costUsd: result.costUsd,
      preparationCostUsd,
      durationMs: Date.now() - started,
      prompt: { system: prompt.systemInstruction, user: prompt.userPrompt },
    };
  } catch (error) {
    logger.warn("AI test run failed", { taskId, by: admin, error: (error as Error).message });
    throw new HttpsError("internal", (error as Error).message, {
      prompt: { system: prompt.systemInstruction, user: prompt.userPrompt },
    });
  }
});
