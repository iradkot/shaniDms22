import type {ChatModelFallback} from '../llm/personalChatModels';

export type ModelUse = {id: string; fallback: ChatModelFallback | undefined};
const validId = /^[A-Za-z0-9._-]{1,64}$/;

// Only adapter-confirmed IDs and fixed reason codes reach the shareable
// transcript. Never copy upstream messages or let a writer name itself.
export function modelCheck(
  title: string,
  use: ModelUse | undefined,
  he: boolean,
) {
  if (!use || !validId.test(use.id)) {
    return;
  }
  const {id, fallback} = use;
  const details = [title, id];
  for (const rejection of [fallback, fallback?.intermediate]) {
    if (!rejection || !validId.test(rejection.requested)) {
      continue;
    }
    const reason =
      rejection.reason === 'unsupported_model'
        ? he
          ? 'השרת לא אישר את המודל'
          : 'Server rejected'
        : he
        ? 'המודל לא זמין אצל הספק'
        : 'Unavailable from provider';
    details.push(reason + ' ' + rejection.requested);
  }
  return details.join(' · ');
}
