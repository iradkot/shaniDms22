import React, {useContext, useMemo} from 'react';
import {Text} from 'react-native-svg';
import {useTheme} from 'styled-components/native';
import {ThemeType} from 'app/types/theme';
import Tooltip from './Tooltip';
import {GraphStyleContext} from '../../contextStores/GraphStyleContext';
import {getClampedTooltipPosition} from 'app/components/charts/tooltipPosition';
import {getSvgTooltipTextLayout} from 'app/components/charts/svgTooltipLayout';
import SvgTooltipBox from 'app/components/charts/SvgTooltipBox';
import {cgmTooltipContent} from '../../utils/cgmTooltipContent';
import {glucoseChartColor} from 'app/components/charts/chartPalette';
import {useGlucoseChartThresholds} from 'app/components/charts/GlucoseChartThresholdsContext';

import {addOpacity} from 'app/style/styling.utils';
import type {CgmGraphTooltipModel} from '../../hooks/useCgmGraphTooltipModel';

type Props = Pick<
  CgmGraphTooltipModel,
  'closestBgSample' | 'tooltipBolusEvents' | 'tooltipCarbEvents'
> & {x: number; y: number};

const CgmTooltip = ({
  x,
  y,
  closestBgSample: bg,
  tooltipBolusEvents: boluses,
  tooltipCarbEvents: carbs,
}: Props) => {
  const theme = useTheme() as ThemeType;
  const thresholds = useGlucoseChartThresholds();
  const [{graphWidth, graphHeight}] = useContext(GraphStyleContext);
  const {rows, tooltipWidth, bgOnly, single} = useMemo(
    () => cgmTooltipContent(bg, boluses, carbs),
    [bg, boluses, carbs],
  );

  const fontSize = theme.typography.size.xs;

  const {
    textX,
    rowYs,
    height: tooltipHeight,
  } = getSvgTooltipTextLayout({
    rows: rows.length,
    fontSize,
    lineHeightMultiplier: theme.typography.lineHeight.normal,
    paddingX: theme.spacing.md,
    paddingY: theme.spacing.sm,
  });

  const {x: tooltipX, y: tooltipY} = getClampedTooltipPosition({
    pointX: x,
    pointY: y,
    tooltipWidth,
    tooltipHeight,
    containerWidth: graphWidth,
    containerHeight: graphHeight,
    offset: theme.spacing.md,
    placement: 'top',
  });

  const bgColor = bg
    ? glucoseChartColor(bg.sgv, theme, thresholds)
    : theme.textColor;
  const textStyle = {
    fontSize: String(fontSize),
    fontFamily: theme.typography.fontFamily,
    textAnchor: 'start' as const,
  };
  const rowOpacity = (index: number) => {
    if (bgOnly) return 1;
    if (!bg) return index === 0 ? 0.95 : 0.85;
    if (index === rows.length - 1) return 0.85;
    return index === (single ? 0 : 1) ? 0.95 : 0.9;
  };
  return (
    <Tooltip
      x={tooltipX}
      y={tooltipY}
      width={tooltipWidth}
      height={tooltipHeight}>
      <SvgTooltipBox width={tooltipWidth} height={tooltipHeight} />
      {bgOnly ? (
        <Text
          {...textStyle}
          x={textX + 0.5}
          y={rowYs[0]! + 0.5}
          fill={addOpacity(theme.shadowColor, 0.35)}>
          {rows[0]}
        </Text>
      ) : null}
      {rows.map((row, index) => (
        <Text
          {...textStyle}
          key={String(index)}
          x={textX}
          y={rowYs[index]!}
          fill={index === 0 ? bgColor : theme.textColor}
          opacity={rowOpacity(index)}>
          {row}
        </Text>
      ))}
    </Tooltip>
  );
};

export default CgmTooltip;
