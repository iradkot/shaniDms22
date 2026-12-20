import React, {useRef} from 'react';
import {View, type GestureResponderEvent, Platform} from 'react-native';
import type {ChartTouchEvent} from '../../../components/charts/interaction/chartTouch.types';
import {clamp, frame, hour, unscale, type WindowState} from './timeline';
interface Props {
  children: React.ReactNode;
  width: number;
  height: number;
  window: WindowState;
  limit: number;
  history: number;
  lens: boolean;
  rail?: boolean;
  onChange: (state: WindowState) => void;
  onTap: (time: number, x: number, y: number) => void;
}
interface Drag {
  x: number;
  y: number;
  window: WindowState;
  distance: number;
  edge: number;
  moving: boolean;
}
export function Surface({
  children,
  width,
  height,
  window,
  limit,
  history,
  lens,
  rail,
  onChange,
  onTap,
}: Props) {
  const drag = useRef<Drag | undefined>(undefined);
  const decode = (event: ChartTouchEvent) => {
    const n = event.nativeEvent,
      pt = n.touches?.[0] ?? n.changedTouches?.[0] ?? n,
      other = n.touches?.[1];
    const bounds = (
      event.currentTarget as {
        getBoundingClientRect?: () => {left: number; top: number};
      }
    )?.getBoundingClientRect?.();
    const ratio = 360 / width;
    const x =
      (bounds
        ? (pt.clientX ?? pt.pageX ?? 0) - bounds.left
        : pt.locationX ?? 0) * ratio;
    const y =
      (bounds
        ? ((pt as {clientY?: number}).clientY ?? pt.pageY ?? 0) - bounds.top
        : pt.locationY ?? 0) * (rail ? ratio : 334 / height);
    return {
      x,
      y,
      distance: other ? Math.abs((pt.pageX ?? 0) - (other.pageX ?? 0)) : 0,
    };
  };
  const begin = (event: ChartTouchEvent) => {
    const {x, y, distance} = decode(event);
    const right = 351 - (342 * (limit - window.end)) / history,
      left = right - (342 * window.span) / history;
    const hit = Math.min(14, (right - left) * 0.32);
    drag.current = {
      x,
      y,
      distance,
      window,
      edge: !rail
        ? 0
        : Math.abs(x - left) < hit
        ? -1
        : Math.abs(x - right) < hit
        ? 1
        : 0,
      moving: false,
    };
  };
  const move = (event: ChartTouchEvent) => {
    const d = drag.current;
    if (!d) {
      return;
    }
    const {x, y, distance} = decode(event),
      dx = x - d.x,
      dy = y - d.y;
    const {span, end} = d.window;
    if (distance && !d.distance) {
      begin(event);
      return;
    }
    if (d.distance) {
      if (!distance) {
        return;
      }
      d.moving = true;
      const length = clamp((span * d.distance) / distance, hour, history);
      onChange(frame(end + (length - span) / 2, length, limit, history));
      return;
    }
    if (!d.moving && Math.abs(dy) > 5 && Math.abs(dy) > Math.abs(dx)) {
      drag.current = undefined;
      return;
    }
    if (!d.moving && Math.abs(dx) < 4) {
      return;
    }
    d.moving = true;
    const delta = (history * dx) / 342;
    if (d.edge === -1) {
      onChange(
        frame(
          end,
          Math.min(span - delta, end - limit + history),
          limit,
          history,
        ),
      );
    } else if (d.edge === 1) {
      const next = clamp(end + delta, end - span + hour, limit);
      onChange(frame(next, span + next - end, limit, history));
    } else {
      onChange(
        frame(
          end + (rail ? delta : (-dx * span) / (304 * (lens ? 2.6 : 1))),
          span,
          limit,
          history,
        ),
      );
    }
  };
  const cancel = () => {
    drag.current = undefined;
  };
  const finish = () => {
    const d = drag.current;
    cancel();
    if (!d || d.moving || d.distance) {
      return;
    }
    if (rail) {
      onChange(
        frame(
          limit - history + ((d.x - 9) * history) / 342 + window.span / 2,
          window.span,
          limit,
          history,
        ),
      );
    } else {
      onTap(
        window.end -
          window.span +
          window.span * unscale(clamp((d.x - 32) / 304, 0, 1), lens),
        d.x,
        d.y,
      );
    }
  };
  const mouse =
    Platform.OS === 'web'
      ? {
          onMouseDown: (a: GestureResponderEvent) => begin(a),
          onMouseMove: (a: GestureResponderEvent) => move(a),
          onMouseUp: finish,
          onMouseLeave: cancel,
        }
      : {};
  return (
    <View
      testID={rail ? 'explorer-rail' : 'explorer-plot'}
      {...mouse}
      onTouchStart={begin}
      onTouchMove={move}
      onTouchEnd={finish}
      onTouchCancel={cancel}>
      <View pointerEvents="none">{children}</View>
    </View>
  );
}
