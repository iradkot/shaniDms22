import React from 'react';
import renderer, {act, type ReactTestRenderer} from 'react-test-renderer';
import {PersonalPatternsContent} from 'app/product/ai/PersonalPatterns';
import type {AiAnalystModuleRuntime} from 'app/product/ai/runtime';
import {ScrollView} from 'react-native';
import {
  useRecommendationRuntime,
  type RecommendationRuntimePorts,
} from 'app/product/ai/useRecommendationRuntime';

const noop = async () => undefined;
const base: AiAnalystModuleRuntime = {
  snapshot: {
    availability: 'ready',
    surface: {kind: 'landing'},
    activeSpecialist: 'general-chat',
    visibleContext: undefined,
    messages: [],
    draft: '',
    busy: false,
    progress: '',
    error: undefined,
    history: [],
    historyBusy: false,
  },
  setDraft: () => undefined,
  start: noop,
  send: noop,
  retry: noop,
  cancel: () => undefined,
  openLanding: () => undefined,
  openHistory: noop,
  openHistoryDetail: () => undefined,
  resumeConversation: noop,
  deleteConversation: noop,
  clearHistory: noop,
  openSettings: () => undefined,
};

const samples = (days: number) => {
  const end = new Date().setHours(0, 0, 0, 0);
  return Array.from({length: days * 288}, (_, index) => {
    const timestampMs = end - (index + 1) * 300_000;
    const hour = new Date(timestampMs).getHours();
    return {timestampMs, valueMgDl: hour >= 6 && hour < 12 ? 160 : 110};
  });
};

const trees: ReactTestRenderer[] = [];
afterEach(() => {
  act(() => trees.splice(0).forEach(tree => tree.unmount()));
});

const setup = (over: Partial<RecommendationRuntimePorts> = {}) => {
  const rows = new Map<string, string>();
  const chat = jest.fn<
    ReturnType<RecommendationRuntimePorts['chat']>,
    Parameters<RecommendationRuntimePorts['chat']>
  >(async (_messages, _signal, call) =>
    call?.phase === 'plan' ? JSON.stringify({reads: []}) : 'Hello.',
  );
  const ports: RecommendationRuntimePorts = {
    scopeId: 'scope-A',
    locale: 'en',
    storage: {
      getItem: async key => rows.get(key) ?? null,
      setItem: async (key, value) => {
        rows.set(key, value);
      },
    },
    chat,
    loadEvidence: async () => '',
    loadPatternGlucose: async () => ({
      samples: samples(28),
      thresholds: {
        veryLowMaxMgDl: 54,
        targetMinMgDl: 70,
        targetMaxMgDl: 180,
        highMaxMgDl: 250,
      },
    }),
    ...over,
  };
  return {ports, chat, rows};
};

const mount = async (ports: RecommendationRuntimePorts) => {
  let runtime: AiAnalystModuleRuntime = base;
  const Harness = ({input}: {input: RecommendationRuntimePorts}) => {
    runtime = useRecommendationRuntime(base, input);
    return runtime.personalPatterns ? (
      <PersonalPatternsContent
        locale={input.locale}
        view={runtime.personalPatterns}
      />
    ) : null;
  };
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<Harness input={ports} />);
  });
  trees.push(tree);
  return {
    get runtime() {
      return runtime;
    },
    tree,
    update: (input: RecommendationRuntimePorts) =>
      act(async () => tree.update(<Harness input={input} />)),
    press: (id: string) =>
      act(async () => tree.root.findByProps({testID: id}).props.onPress()),
    has: (id: string) => tree.root.findAllByProps({testID: id}).length > 0,
  };
};
const writerContext = (chat: ReturnType<typeof setup>['chat']) =>
  chat.mock.calls
    .map(([messages]) => messages[1]?.content ?? '')
    .filter(content => content.includes('patientContext'))
    .map(content => String(JSON.parse(content).patientContext));

describe('My patterns', () => {
  it('sends a pattern to chat only after approval, and stops on request', async () => {
    const {ports, chat} = setup();
    const view = await mount(ports);
    expect(view.has('ai-pattern-highest-part')).toBe(true);
    await act(async () => view.runtime.sendQuestion?.('Hello'));
    expect(writerContext(chat).length).toBeGreaterThan(0);
    expect(writerContext(chat).join('')).not.toContain('highest median');

    chat.mockClear();
    await view.press('ai-pattern-highest-part-use');
    expect(view.has('ai-pattern-highest-part-stop')).toBe(true);
    await act(async () => view.runtime.sendQuestion?.('Hello again'));
    expect(writerContext(chat).join('')).toContain('highest median');

    chat.mockClear();
    await view.press('ai-pattern-highest-part-stop');
    await act(async () => view.runtime.sendQuestion?.('Hello once more'));
    expect(writerContext(chat).join('')).not.toContain('highest median');
  });

  it('states once what approval shares, outside the scrolling list', async () => {
    const {ports} = setup();
    for (const [locale, sentence] of [
      ['en', 'Only patterns you approve are sent to the AI service'],
      ['he', 'רק דפוס שאישרת נשלח לשירות ה־AI'],
    ] as const) {
      const view = await mount({...ports, locale});
      expect(view.has('ai-pattern-highest-part-use')).toBe(true);
      expect(JSON.stringify(view.tree.toJSON()).split(sentence)).toHaveLength(
        2,
      );
      const privacy = {testID: 'ai-patterns-privacy'};
      expect(view.has(privacy.testID)).toBe(true);
      expect(
        view.tree.root.findByType(ScrollView).findAllByProps(privacy),
      ).toEqual([]);
    }
  });

  it('keeps the list while recalculating, and unchanged items on a decision', async () => {
    const {ports} = setup();
    let gate = Promise.resolve();
    const load = ports.loadPatternGlucose!;
    const view = await mount({
      ...ports,
      loadPatternGlucose: async signal => {
        await gate;
        return load(signal);
      },
    });
    const before = view.runtime.personalPatterns!;
    expect(before.items.length).toBeGreaterThan(1);
    await view.press('ai-pattern-highest-part-use');
    const after = view.runtime.personalPatterns!;
    expect(after.decide).toBe(before.decide);
    after.items.forEach((item, index) =>
      expect(item === before.items[index]).toBe(
        item.pattern.id !== 'highest-part',
      ),
    );
    let finish = () => {};
    gate = new Promise<void>(resolve => {
      finish = resolve;
    });
    let refreshing!: Promise<void>;
    await act(async () => {
      refreshing = after.refresh();
    });
    expect(view.runtime.personalPatterns?.status).toBe('loading');
    expect(view.has('ai-pattern-highest-part-stop')).toBe(true);
    await act(async () => {
      finish();
      await refreshing;
    });
    expect(view.runtime.personalPatterns?.status).toBe('ready');
  });

  it('cannot approve while memory is off, and shares nothing already approved', async () => {
    const {ports, chat} = setup();
    const view = await mount(ports);
    await view.press('ai-pattern-highest-part-use');
    await act(async () =>
      view.runtime.savePatientMemory?.({enabled: false, instructions: ''}),
    );
    await act(async () => view.runtime.sendQuestion?.('Hello'));
    expect(writerContext(chat).join('')).not.toContain('highest median');
    await view.press('ai-pattern-highest-part-stop');
    expect(
      view.tree.root.findByProps({testID: 'ai-pattern-highest-part-use'}).props
        .disabled,
    ).toBe(true);
  });

  it('clears decisions together with personal memory', async () => {
    const {ports, rows} = setup();
    const view = await mount(ports);
    await view.press('ai-pattern-highest-part-use');
    await act(async () => view.runtime.clearPatientMemory?.());
    expect(view.has('ai-pattern-highest-part-use')).toBe(true);
    const stored = [...rows].find(([key]) => key.includes('patterns'));
    expect(JSON.parse(stored?.[1] ?? '').records).toEqual([]);
  });

  it('keeps an optional correction and can bring the pattern back', async () => {
    const {ports} = setup();
    const view = await mount(ports);
    const id = 'ai-pattern-highest-part';
    await view.press(id + '-not-accurate');
    await act(async () =>
      view.tree.root
        .findByProps({testID: id + '-correction'})
        .props.onChangeText('I was away'),
    );
    await view.press(id + '-correction-save');
    expect(view.has(id)).toBe(false);
    await view.press('ai-patterns-aside');
    expect(JSON.stringify(view.tree.toJSON())).toContain('I was away');
    await view.press(id + '-restore');
    expect(view.has(id + '-use')).toBe(true);
  });

  it('explains too little data and a failed read, without any pattern', async () => {
    const {ports} = setup();
    const load = ports.loadPatternGlucose!;
    const short = await mount({
      ...ports,
      loadPatternGlucose: async signal => ({
        ...(await load(signal)),
        samples: samples(9),
      }),
    });
    expect(short.has('ai-patterns-insufficient')).toBe(true);
    expect(short.runtime.personalPatterns?.items).toEqual([]);
    const failed = await mount({
      ...ports,
      loadPatternGlucose: async () => {
        throw new Error('offline');
      },
    });
    expect(failed.has('ai-patterns-error')).toBe(true);
  });

  it('drops the previous workspace, including a read that finishes late', async () => {
    const {ports} = setup();
    let finish = () => {};
    const gate = new Promise<void>(resolve => {
      finish = resolve;
    });
    const load = ports.loadPatternGlucose!;
    const view = await mount({
      ...ports,
      loadPatternGlucose: async signal => {
        await gate;
        return load(signal);
      },
    });
    await view.update({...ports, scopeId: 'scope-B'});
    await act(async () => finish());
    expect(view.runtime.personalPatterns?.items).toEqual([]);
  });

  it('is absent when the host cannot read glucose history', async () => {
    const {ports} = setup();
    const {scopeId, locale, storage, chat, loadEvidence} = ports;
    const view = await mount({scopeId, locale, storage, chat, loadEvidence});
    expect(view.runtime.personalPatterns).toBeUndefined();
  });
});
