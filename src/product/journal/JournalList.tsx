import React from 'react';
import {StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {JournalButton, JournalFormActions} from './JournalControls';
import {journalStyles} from './JournalScreen';
import type {JournalCardStatus} from './journalCard';
import type {JournalPresentationLocale} from './presentJournalError';
import type {JournalListControls} from './useJournalList';

const COPY = {
  en: {trash: 'Trash', emptyTrash: 'Trash is empty.', loadMore: 'Load more'},
  he: {trash: 'סל מחזור', emptyTrash: 'סל המחזור ריק.', loadMore: 'טעינת עוד'},
} as const;

export function JournalList<Card extends {readonly id: string}>({
  cards,
  controls,
  locale,
  copy,
  testID,
  renderCard,
}: {
  readonly cards: readonly Card[];
  readonly controls: JournalListControls;
  readonly locale: JournalPresentationLocale;
  readonly copy: {
    readonly active: string;
    readonly empty: string;
  };
  readonly testID: string;
  readonly renderCard: (card: Card) => React.ReactNode;
}) {
  const shared = COPY[locale];
  const {showTrash, setShowTrash, loadMore} = controls;
  const rtl = locale === 'he';
  const {width} = useWindowDimensions();
  const columns = width >= 760 ? 2 : 1;
  return (
    <>
      <JournalFormActions locale={locale}>
        <JournalButton
          label={copy.active}
          onPress={() => setShowTrash(false)}
          testID={testID + '-show-active'}
          tone={showTrash ? 'secondary' : 'primary'}
        />
        <JournalButton
          label={shared.trash}
          onPress={() => setShowTrash(true)}
          testID={testID + '-show-trash'}
          tone={showTrash ? 'primary' : 'secondary'}
        />
      </JournalFormActions>

      {cards.length === 0 ? (
        <Text style={[styles.empty, rtl && journalStyles.rtlText]}>
          {showTrash ? shared.emptyTrash : copy.empty}
        </Text>
      ) : (
        <View style={[styles.grid, rtl && journalStyles.rowReverse]}>
          {cards.map(card => (
            <View
              key={card.id}
              style={columns === 2 ? styles.halfColumn : styles.fullColumn}>
              {renderCard(card)}
            </View>
          ))}
        </View>
      )}

      {loadMore ? (
        <JournalButton
          label={shared.loadMore}
          onPress={loadMore}
          testID={testID + '-load-more'}
          tone="quiet"
        />
      ) : null}
    </>
  );
}

export function JournalCardHeader({
  model,
  locale,
}: {
  readonly model: JournalCardStatus & {
    readonly title: string;
    readonly timeLabel: string;
    readonly stateLabel?: string;
  };
  readonly locale: JournalPresentationLocale;
}) {
  const rtl = locale === 'he';
  return (
    <View style={[styles.cardHeader, rtl && journalStyles.rowReverse]}>
      <View style={styles.cardTitleBlock}>
        <Text style={[styles.cardTitle, rtl && journalStyles.rtlText]}>
          {model.title}
        </Text>
        <Text style={[styles.time, rtl && journalStyles.rtlText]}>
          {model.timeLabel}
          {model.stateLabel ? ' · ' + model.stateLabel : ''}
        </Text>
      </View>
      <View
        style={[
          styles.syncBadge,
          model.syncTone === 'attention' && styles.syncAttention,
          model.syncTone === 'warning' && styles.syncWarning,
        ]}>
        <Text style={styles.syncText}>{model.syncLabel}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {color: '#5C6875', fontSize: 16, lineHeight: 24, paddingVertical: 30},
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  fullColumn: {width: '100%'},
  halfColumn: {width: '48.8%'},
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  cardTitleBlock: {flex: 1, marginEnd: 10},
  cardTitle: {
    color: '#17202A',
    fontSize: 19,
    fontWeight: '800',
    lineHeight: 25,
  },
  time: {color: '#657381', fontSize: 13, lineHeight: 19, marginTop: 2},
  syncBadge: {
    borderRadius: 10,
    backgroundColor: '#E7F1FA',
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  syncAttention: {backgroundColor: '#FFF1D6'},
  syncWarning: {backgroundColor: '#FCE9E7'},
  syncText: {color: '#4E6070', fontSize: 11, fontWeight: '700'},
});
