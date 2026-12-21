import { normalizeKeyword } from '../domain/keywords/normalizer';
import { clampHalfLifeDays, clampMaxDynamicKeywords } from '../domain/scoring/time-decay';
import { isValidColorTheme, isValidThemeMode } from '../domain/theme';
import type { ExclusionRule, InteractionEvent, KeywordRule, UserSettings } from '../domain/types';
import { DEFAULT_USER_SETTINGS } from './types';

/** Clamp numeric settings fields to valid domain bounds and ensure boolean completion flag. */
export function sanitizeSettings(settings?: Partial<UserSettings> | null): UserSettings {
  return {
    halfLifeDays: clampHalfLifeDays(settings?.halfLifeDays ?? DEFAULT_USER_SETTINGS.halfLifeDays),
    maxDynamicKeywords: clampMaxDynamicKeywords(
      settings?.maxDynamicKeywords ?? DEFAULT_USER_SETTINGS.maxDynamicKeywords
    ),
    onboardingCompleted: Boolean(settings?.onboardingCompleted),
    ...(isValidColorTheme(settings?.colorTheme) ? { colorTheme: settings.colorTheme } : {}),
    ...(isValidThemeMode(settings?.themeMode) ? { themeMode: settings.themeMode } : {}),
  };
}

/** Normalize a keyword rule's key and trim its display label. Returns null if key is empty. */
export function normalizeKeywordRule(rule: KeywordRule): KeywordRule | null {
  const keyword = normalizeKeyword(rule.keyword);
  if (!keyword) {
    return null;
  }
  return {
    ...rule,
    keyword,
    displayLabel: rule.displayLabel.trim() || keyword,
  };
}

/** Normalize an exclusion rule's optional target keyword while preserving global rules. */
export function normalizeExclusionRule(rule: ExclusionRule): ExclusionRule {
  const targetNorm = rule.targetKeyword ? normalizeKeyword(rule.targetKeyword) : '';
  if (!targetNorm) {
    return {
      id: rule.id,
      excludePhrase: rule.excludePhrase,
      createdAt: rule.createdAt,
    };
  }
  return {
    id: rule.id,
    targetKeyword: targetNorm,
    targetDisplayLabel: rule.targetDisplayLabel?.trim() || targetNorm,
    excludePhrase: rule.excludePhrase,
    createdAt: rule.createdAt,
  };
}

/** Migrate an interaction event for renameKeyword, deduplicating normalized keywords. */
export function migrateEventForRename(
  event: InteractionEvent,
  oldNorm: string,
  newNorm: string,
  newTrimmed: string
): InteractionEvent | null {
  let changed = false;
  const nextKeywords: string[] = [];
  const seen = new Set<string>();

  for (const raw of event.keywords) {
    const norm = normalizeKeyword(raw);
    if (!norm) continue;

    if (norm === oldNorm) {
      changed = true;
      if (!seen.has(newNorm)) {
        seen.add(newNorm);
        nextKeywords.push(newTrimmed);
      }
    } else if (!seen.has(norm)) {
      seen.add(norm);
      nextKeywords.push(raw);
    } else {
      changed = true;
    }
  }

  let nextArticleId = event.articleId;
  if (event.articleId === `manual:${oldNorm}`) {
    const targetArticleId = `manual:${newNorm}`;
    if (targetArticleId !== event.articleId) {
      nextArticleId = targetArticleId;
      changed = true;
    }
  }

  if (!changed) {
    return null;
  }

  return {
    ...event,
    articleId: nextArticleId,
    keywords: nextKeywords,
  };
}

/** Compute the updated KeywordRule when renaming oldNorm -> newNorm/newTrimmed. */
export function resolveRenamedKeywordRule(
  oldRule: KeywordRule | undefined,
  existingNewRule: KeywordRule | undefined,
  oldNorm: string,
  newNorm: string,
  newTrimmed: string
): KeywordRule | null {
  if (!oldRule) {
    return null;
  }
  if (oldNorm !== newNorm && existingNewRule) {
    return {
      ...existingNewRule,
      keyword: newNorm,
      displayLabel: newTrimmed,
    };
  }
  return {
    ...oldRule,
    keyword: newNorm,
    displayLabel: newTrimmed,
  };
}

/** Migrate a conditional exclusion rule if its targetKeyword matches oldNorm. */
export function migrateExclusionRuleForRename(
  rule: ExclusionRule,
  oldNorm: string,
  newNorm: string,
  newTrimmed: string
): ExclusionRule | null {
  if (!rule.targetKeyword) {
    return null;
  }
  if (normalizeKeyword(rule.targetKeyword) !== oldNorm) {
    return null;
  }
  return {
    ...rule,
    targetKeyword: newNorm,
    targetDisplayLabel: newTrimmed,
  };
}

/** Determine whether an event should be unchanged, updated, or deleted during deleteKeyword. */
export function migrateEventForDelete(
  event: InteractionEvent,
  norm: string
): { action: 'unchanged' } | { action: 'delete' } | { action: 'update'; event: InteractionEvent } {
  const remaining: string[] = [];
  let removed = false;

  for (const raw of event.keywords) {
    if (normalizeKeyword(raw) === norm) {
      removed = true;
    } else {
      remaining.push(raw);
    }
  }

  if (!removed) {
    return { action: 'unchanged' };
  }
  if (remaining.length === 0) {
    return { action: 'delete' };
  }
  return {
    action: 'update',
    event: {
      ...event,
      keywords: remaining,
    },
  };
}
