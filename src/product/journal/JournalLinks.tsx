import React from 'react';
import {Text, View} from 'react-native';
import type {
  ActivitySnapshot,
  MealSnapshot,
  ActivityExternalCandidate,
  MealExternalCandidate,
  ExternalRecordReference,
  SupportingTreatmentPurpose,
  CarbPurpose,
} from '../../modules/journal';
import {
  JournalButton,
  JournalFormActions,
  JournalNotice,
} from './JournalControls';
import {
  journalDetailCopy,
  mealDetailStyles,
  activityDetailStyles,
} from './JournalDetail';
import type {JournalPresentationLocale} from './presentJournalError';
import {recordIdentity, testIdentity} from './useJournalDetail';

const LINK_COPY = {
  en: {
    candidateActivity: 'Activity record',
    linkActivity: 'Link activity record',
    candidateCarb: (grams: number) => `${grams} g carbohydrate record`,
    purposes: {
      meal: 'Link as meal report',
      low_treatment: 'Link as low treatment',
      unknown: 'Link, purpose unknown',
      bolus: 'Link as bolus context',
      correction: 'Link as correction context',
      other: 'Link as other treatment',
    },
    moveAs: (purpose: string) => `Move here · ${purpose}`,
  },
  he: {
    candidateActivity: 'רשומת פעילות',
    linkActivity: 'קישור רשומת הפעילות',
    candidateCarb: (grams: number) => `רשומת פחמימות של ${grams} גר׳`,
    purposes: {
      meal: 'קישור כדיווח ארוחה',
      low_treatment: 'קישור כטיפול בהיפו',
      unknown: 'קישור ללא סיווג',
      bolus: 'קישור כבולוס תומך',
      correction: 'קישור כתיקון תומך',
      other: 'קישור כטיפול אחר',
    },
    moveAs: (purpose: string) => `העברה לכאן · ${purpose}`,
  },
} as const;

type Candidate = MealExternalCandidate | ActivityExternalCandidate;
type Props = {
  readonly locale: JournalPresentationLocale;
  readonly busy: string | undefined;
  readonly formatTime: (time: number) => string;
  readonly copy: {
    readonly details: string;
    readonly linksReadOnly: string;
    readonly findLinks: string;
    readonly confirmMove: (source: string) => string;
  };
  readonly refreshLink: (record: ExternalRecordReference) => void;
  readonly unlink: (record: ExternalRecordReference) => void;
  readonly findCandidates: () => void;
  readonly candidateError: string | undefined;
  readonly empty: boolean;
  readonly linkedOwner: (
    candidate: Candidate,
  ) => MealSnapshot | ActivitySnapshot | undefined;
  readonly pendingRecordKey: ExternalRecordReference['recordKey'] | undefined;
  readonly confirmTransfer: () => void;
  readonly cancelTransfer: () => void;
} & (
  | {
      readonly kind: 'meal';
      readonly entry: MealSnapshot;
      readonly availableCandidates:
        | readonly MealExternalCandidate[]
        | undefined;
      readonly chooseLinkAction: (
        candidate: MealExternalCandidate,
        purpose: CarbPurpose | SupportingTreatmentPurpose,
      ) => void;
    }
  | {
      readonly kind: 'activity';
      readonly entry: ActivitySnapshot;
      readonly availableCandidates:
        | readonly ActivityExternalCandidate[]
        | undefined;
      readonly chooseLinkAction: (
        candidate: ActivityExternalCandidate,
        purpose?: SupportingTreatmentPurpose,
      ) => void;
    }
);

function actionsFor(props: Props, candidate: Candidate) {
  if (candidate.kind === 'treatment') {
    return (['bolus', 'correction', 'other'] as const).map(purpose => ({
      purpose,
      onPress: () => props.chooseLinkAction(candidate, purpose),
    }));
  }
  if (props.kind === 'meal' && candidate.kind === 'carbohydrate') {
    return (['meal', 'low_treatment', 'unknown'] as const).map(purpose => ({
      purpose,
      onPress: () => props.chooseLinkAction(candidate, purpose),
    }));
  }
  if (props.kind === 'activity' && candidate.kind === 'activity') {
    return [
      {
        purpose: 'activity' as const,
        onPress: () => props.chooseLinkAction(candidate),
      },
    ];
  }
  return [];
}

export function JournalLinks(props: Props) {
  const {
    kind,
    entry,
    locale,
    busy,
    formatTime,
    refreshLink,
    unlink,
    findCandidates,
    candidateError,
    availableCandidates,
    empty,
    linkedOwner,
    pendingRecordKey,
    confirmTransfer,
    cancelTransfer,
  } = props;
  const styles = kind === 'meal' ? mealDetailStyles : activityDetailStyles;
  const copy = {
    ...journalDetailCopy[locale],
    ...LINK_COPY[locale],
    ...props.copy,
  };
  const rtl = locale === 'he';
  return (
    <View style={styles.linksSection}>
      <Text
        accessibilityRole="header"
        style={[styles.sectionTitle, rtl && styles.rtlText]}>
        {copy.linksTitle}
      </Text>
      <Text style={[styles.body, rtl && styles.rtlText]}>
        {copy.linksReadOnly}
      </Text>
      {entry.externalLinks.map(link => {
        const id = testIdentity(link);
        const snapshot =
          link.external.kind === 'available'
            ? link.external.snapshot
            : link.external.lastKnown;
        const label =
          link.role.kind === 'activity'
            ? copy.candidateActivity
            : link.role.kind === 'reported_carbohydrate'
            ? copy.candidateCarb(
                snapshot?.kind === 'carbohydrate'
                  ? snapshot.carbohydratesGrams
                  : 0,
              )
            : copy.candidateTreatment(
                snapshot?.kind === 'treatment'
                  ? snapshot.insulinUnits
                  : undefined,
              );
        return (
          <View
            key={link.record.recordKey}
            style={[styles.linkItem, rtl && styles.rowReverse]}>
            <View style={styles.linkText}>
              <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                {label}
              </Text>
              <Text style={[styles.meta, rtl && styles.rtlText]}>
                {recordIdentity(link.record)}
                {link.external.kind === 'unavailable'
                  ? ` · ${copy.unavailable}`
                  : ''}
              </Text>
            </View>
            <JournalFormActions locale={locale}>
              <JournalButton
                disabled={busy !== undefined}
                label={copy.refresh}
                onPress={() => refreshLink(link.record)}
                testID={`${kind}-refresh-${id}`}
                tone="secondary"
              />
              <JournalButton
                disabled={busy !== undefined}
                label={copy.unlink}
                onPress={() => unlink(link.record)}
                testID={`${kind}-unlink-${id}`}
                tone="quiet"
              />
            </JournalFormActions>
          </View>
        );
      })}
      {candidateError ? (
        <JournalNotice locale={locale} message={candidateError} />
      ) : null}
      <JournalButton
        disabled={busy !== undefined || entry.lifecycle.kind === 'trashed'}
        label={busy === 'find' ? copy.findingLinks : copy.findLinks}
        onPress={findCandidates}
        testID={`${kind}-find-links-${entry.id}`}
      />
      {empty ? (
        <Text style={[styles.meta, rtl && styles.rtlText]}>
          {copy.noCandidates}
        </Text>
      ) : null}
      {availableCandidates?.map(candidate => {
        const id = testIdentity(candidate);
        const owner = linkedOwner(candidate);
        const transferPending = pendingRecordKey === candidate.record.recordKey;
        return (
          <View key={candidate.record.recordKey} style={styles.candidate}>
            <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
              {candidate.kind === 'activity'
                ? copy.candidateActivity
                : candidate.kind === 'carbohydrate'
                ? copy.candidateCarb(candidate.snapshot.carbohydratesGrams)
                : copy.candidateTreatment(candidate.snapshot.insulinUnits)}
            </Text>
            <Text style={[styles.meta, rtl && styles.rtlText]}>
              {formatTime(
                candidate.kind === 'activity'
                  ? candidate.snapshot.startedAt
                  : candidate.kind === 'carbohydrate'
                  ? candidate.snapshot.externalCarbTime
                  : candidate.snapshot.treatmentTime,
              )}{' '}
              · {candidate.reason}
            </Text>
            <JournalFormActions locale={locale}>
              {actionsFor(props, candidate).map(({purpose, onPress}) => {
                const label =
                  purpose === 'activity'
                    ? copy.linkActivity
                    : copy.purposes[purpose];
                const suffix =
                  purpose === 'activity'
                    ? ''
                    : '-' + (purpose === 'low_treatment' ? 'low' : purpose);
                return (
                  <JournalButton
                    key={purpose}
                    disabled={busy !== undefined}
                    label={owner === undefined ? label : copy.moveAs(label)}
                    tone={
                      purpose === 'activity' || purpose === 'meal'
                        ? 'primary'
                        : 'secondary'
                    }
                    onPress={onPress}
                    testID={kind + '-link-' + id + suffix}
                  />
                );
              })}
            </JournalFormActions>
            {transferPending && owner !== undefined ? (
              <View
                style={styles.transferConfirmation}
                testID={`${kind}-transfer-confirmation-${id}`}>
                <Text style={[styles.bodyStrong, rtl && styles.rtlText]}>
                  {copy.confirmMove(
                    owner.kind === 'activity'
                      ? owner.customName ?? copy.candidateActivity
                      : owner.name ?? copy.details,
                  )}
                </Text>
                <JournalFormActions locale={locale}>
                  <JournalButton
                    disabled={busy !== undefined}
                    label={copy.confirm}
                    onPress={confirmTransfer}
                    testID={`${kind}-transfer-confirm-${id}`}
                    tone="primary"
                  />
                  <JournalButton
                    disabled={busy !== undefined}
                    label={copy.cancel}
                    onPress={cancelTransfer}
                    testID={`${kind}-transfer-cancel-${id}`}
                    tone="quiet"
                  />
                </JournalFormActions>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
