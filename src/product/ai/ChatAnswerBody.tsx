import React, {memo, useMemo} from 'react';
import {Platform, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type {AiLocale} from '../../modules/ai';
import {
  inlineRuns,
  parseAnswerBlocks,
  type AnswerBlock,
} from './chatAnswerBlocks';
import {chatStyles} from './ChatTheme';

/** A reply as headings, lists and paragraphs. Every block remains selectable
 * text, and the selection dialog still covers the whole answer. */
export const ChatAnswerBody = memo(function ChatAnswerBody({
  content,
  locale,
  testID,
  accessible,
  selectable,
  renderText,
}: {
  content: string;
  locale: AiLocale;
  testID: string;
  accessible: boolean;
  selectable: boolean;
  renderText(text: string): React.ReactNode;
}) {
  const {s, colors} = useStyles();
  const he = locale === 'he';
  const rtl = he && s.rtl;
  const reverse = he && s.reverse;
  const text = (block: AnswerBlock, style?: object) => (
    <Text
      accessible={accessible}
      selectable={selectable}
      {...(block.kind === 'heading'
        ? {accessibilityRole: 'header' as const}
        : {})}
      style={[s.text, rtl, style]}>
      {inlineRuns(block.text).map(({text: run, bold}, index) =>
        bold ? (
          <Text key={index} style={s.bold}>
            {renderText(run)}
          </Text>
        ) : (
          <React.Fragment key={index}>{renderText(run)}</React.Fragment>
        ),
      )}
    </Text>
  );
  const blocks = useMemo(() => parseAnswerBlocks(content), [content]);
  return (
    <View testID={testID} style={s.body}>
      {blocks.map((block, index) => {
        const {kind} = block;
        const list = kind === 'bullet' || kind === 'step';
        // Items of one list sit closer together than separate thoughts.
        const previous = blocks[index - 1]?.kind;
        const near = list && previous === kind;
        // A heading belongs to the text below it, not the section above.
        const space =
          index > 0 &&
          (kind === 'heading'
            ? s.beforeHeading
            : kind === 'nextStep'
            ? s.nextGap
            : previous === 'heading'
            ? s.afterHeading
            : near
            ? s.near
            : s.apart);
        if (list) {
          return (
            <View key={index} style={[s.item, reverse, space]}>
              {kind === 'step' ? (
                <View style={s.step}>
                  <Text style={s.stepText}>{block.step}</Text>
                </View>
              ) : (
                <Text style={s.bullet}>•</Text>
              )}
              {text(block, s.grow)}
            </View>
          );
        }
        if (kind === 'nextStep') {
          return (
            <View
              key={index}
              testID={testID + '-next'}
              style={[s.next, reverse, space]}>
              <Icon
                name={he ? 'arrow-left-circle' : 'arrow-right-circle'}
                size={20}
                color={colors.teal}
                style={s.nextIcon}
              />
              <View style={s.grow}>
                <Text style={[s.nextLabel, rtl]}>
                  {he ? 'צעד הבא' : 'Next step'}
                </Text>
                {/* The label is drawn separately, so this starts a sentence. */}
                {text({
                  ...block,
                  text:
                    block.text.charAt(0).toUpperCase() + block.text.slice(1),
                })}
              </View>
            </View>
          );
        }
        return (
          <View key={index} style={space}>
            {text(block, kind === 'heading' ? s.heading : undefined)}
          </View>
        );
      })}
    </View>
  );
});

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    body: {},
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    grow: {flex: 1, minWidth: 0},
    apart: {marginTop: 12},
    near: {marginTop: 8},
    beforeHeading: {marginTop: 22},
    afterHeading: {marginTop: 6},
    nextGap: {marginTop: 16},
    text: {
      userSelect: 'text',
      fontSize: 16,
      lineHeight: 25,
      color: colors.ink,
      // Resolve punctuation independently for each Hebrew or English block.
      ...(Platform.OS === 'web' ? {unicodeBidi: 'plaintext'} : {}),
    },
    bold: {fontWeight: '700'},
    heading: {
      fontSize: 20,
      lineHeight: 28,
      fontWeight: '700',
      letterSpacing: -0.2,
    },
    item: {flexDirection: 'row', alignItems: 'flex-start', gap: 6},
    bullet: {
      width: 12,
      textAlign: 'center',
      fontSize: 18,
      lineHeight: 25,
      fontWeight: '700',
      color: colors.teal,
    },
    step: {
      marginTop: 1,
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.selected,
    },
    stepText: {
      fontSize: 13,
      lineHeight: 16,
      fontWeight: '700',
      color: colors.teal,
      fontVariant: ['tabular-nums'],
    },
    next: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.selected,
      backgroundColor: colors.soft,
    },
    nextIcon: {marginTop: -1},
    nextLabel: {
      fontSize: 13,
      lineHeight: 18,
      letterSpacing: 0.2,
      fontWeight: '700',
      color: colors.teal,
    },
  }),
);
