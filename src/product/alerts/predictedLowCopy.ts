import {PREDICTED_LOW_THRESHOLD_MG_DL} from '../../modules/alerts';
import type {PredictedLowMinutes} from '../../modules/alerts';
import type {DestinationLocale} from '../destinations';

export const formatPredictedLowCondition = (
  locale: DestinationLocale,
  minutes: PredictedLowMinutes,
): string =>
  locale === 'he'
    ? `תחזית מתחת ל־${PREDICTED_LOW_THRESHOLD_MG_DL} mg/dL בתוך ${minutes} דקות`
    : `Forecast below ${PREDICTED_LOW_THRESHOLD_MG_DL} mg/dL within ${minutes} minutes`;
