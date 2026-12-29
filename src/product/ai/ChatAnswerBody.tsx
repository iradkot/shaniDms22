import React from 'react';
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
export function ChatAnswerBody({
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
  const blocks = parseAnswerBlocks(content);
  return (
    <View testID={testID} style={s.body}>
      {blocks.map((block, index) => {
        const {kind} = block;
        const list = kind === 'bullet' || kind === 'step';
        // Items of one list sit closer together than separate thoughts.
        const near = list && blocks[index - 1]?.kind === kind;
        const space = index > 0 && (near ? s.near : s.apart);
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
                size={22}
                color={colors.teal}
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
}

const useStyles = chatStyles(colors =>
  StyleSheet.create({
    body: {},
    rtl: {textAlign: 'right', writingDirection: 'rtl'},
    reverse: {flexDirection: 'row-reverse'},
    grow: {flex: 1, minWidth: 0},
    apart: {marginTop: 12},
    near: {marginTop: 6},
    text: {
      userSelect: 'text',
      fontSize: 16,
      lineHeight: 25,
      color: colors.ink,
      // Resolve punctuation independently for each Hebrew or English block.
      ...(Platform.OS === 'web' ? {unicodeBidi: 'plaintext'} : {}),
    },
    bold: {fontWeight: '700'},
    heading: {fontSize: 18, lineHeight: 26, fontWeight: '700'},
    item: {flexDirection: 'row', alignItems: 'flex-start', gap: 8},
    bullet: {
      width: 14,
      textAlign: 'center',
      fontSize: 18,
      lineHeight: 25,
      fontWeight: '700',
      color: colors.teal,
    },
    step: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.selected,
    },
    stepText: {fontSize: 13, fontWeight: '700', color: colors.teal},
    next: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      padding: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.teal,
      backgroundColor: colors.soft,
    },
    nextLabel: {
      fontSize: 13,
      lineHeight: 20,
      fontWeight: '700',
      color: colors.teal,
    },
  }),
);
