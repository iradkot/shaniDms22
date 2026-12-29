import React from 'react';
import renderer, {act} from 'react-test-renderer';
import type {AiConversationMessage} from '../../../src/modules/ai';
import {PersonalChatMessage} from '../../../src/product/ai/PersonalChatMessage';
import type {AiAnalystModuleRuntime} from '../../../src/product/ai/runtime';

const message = {
  role: 'assistant',
  content: 'Steady night',
} as AiConversationMessage;
const runtime = (saveFeedback: jest.Mock, snapshot: object = {}) =>
  ({
    saveFeedback,
    snapshot: {busy: false, patientMemory: {enabled: true}, ...snapshot},
  } as unknown as AiAnalystModuleRuntime);

it('stays memoised without showing stale feedback state', async () => {
  const first = jest.fn(async () => undefined);
  const second = jest.fn(async () => undefined);
  const row = (value: AiAnalystModuleRuntime) => (
    <PersonalChatMessage
      message={message}
      index={0}
      locale="en"
      runtime={value}
    />
  );
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(row(runtime(first)));
  });
  const thumb = () => tree.root.findByProps({testID: 'ai-chat-helpful-0'});
  const update = (value: AiAnalystModuleRuntime) =>
    act(() => tree.update(row(value)));

  const before = thumb().props.onPress;
  update(runtime(first));
  expect(thumb().props.onPress).toBe(before);

  update(runtime(first, {busy: true}));
  expect(thumb().props.disabled).toBe(true);

  update(runtime(second));
  await act(async () => {
    await thumb().props.onPress();
  });
  expect(second).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();

  update(runtime(second, {messageFeedback: {0: {rating: 'helpful'}}}));
  expect(thumb().props.accessibilityState.selected).toBe(true);
  act(() => tree.unmount());
});
