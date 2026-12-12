import React from 'react';
import {
  glucoseDirection,
  glucoseDirections,
  unavailableDirection,
} from '../utils/glucose/direction';
import styled, {useTheme} from 'styled-components/native';
import DropShadow from 'react-native-drop-shadow';
import Icon from 'react-native-vector-icons/Ionicons';
import PropTypes from 'prop-types';
import {TrendDirectionString} from 'app/types/notifications';
import {ThemeType} from 'app/types/theme';

const IconTypes = {
  ARROW: 'arrow-up',
  HEART: 'heart',
};

// ArrowIcon only handles rotation; shadow is applied via DropShadow wrapper
const ArrowIcon = styled(Icon)<{rotation: number}>`
  transform: ${({rotation}) => `rotate(${rotation}deg)`};
`;

const ArrowsContainer = styled.View`
  flex-direction: row;
  justify-content: space-around;
  align-items: center;
  width: 55px;
`;

interface DirectionArrowsProps {
  trendDirection: TrendDirectionString;
  size?: number;
  color?: string;
}

const DirectionArrows: React.FC<DirectionArrowsProps> = ({
  trendDirection,
  size = 20,
  color,
}) => {
  const theme = useTheme() as ThemeType;
  const effectiveColor = color || theme.textColor;
  const direction = glucoseDirection(trendDirection);
  const unavailable = unavailableDirection(trendDirection);
  const iconName = unavailable ? IconTypes.HEART : IconTypes.ARROW;
  const iconCount = direction?.symbol.length ?? 1;
  const rotation = direction?.rotation ?? (unavailable ? 270 : 0);

  return (
    <ArrowsContainer>
      {Array.from({length: iconCount}, (_, index) => (
        <DropShadow
          key={index}
          style={{
            shadowColor: effectiveColor,
            shadowOffset: {width: 0, height: 0},
            shadowOpacity: 0.5,
            shadowRadius: 3,
          }}>
          <ArrowIcon
            name={iconName}
            size={size}
            color={effectiveColor}
            rotation={rotation}
          />
        </DropShadow>
      ))}
    </ArrowsContainer>
  );
};

DirectionArrows.propTypes = {
  trendDirection: PropTypes.oneOf([
    ...glucoseDirections,
    'NOT COMPUTABLE',
    'RATE OUT OF RANGE',
  ] as TrendDirectionString[]).isRequired,
  size: PropTypes.number,
  color: PropTypes.string,
};

DirectionArrows.defaultProps = {
  size: 20,
};

export default DirectionArrows;
