import {useRef, useState} from 'react';
import {Keyboard} from 'react-native';

/** An inner submit button and a screen action can both validate before React renders again. */
export function useFormSubmission<T>(
  save: (draft: T) => Promise<void>,
  onFailure: (cause: unknown) => void,
) {
  const submitHandlerRef = useRef<null | (() => void)>(null);
  const saving = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const onSubmit = async (draft: T) => {
    if (saving.current) return;
    saving.current = true;
    setIsSubmitting(true);
    try {
      Keyboard.dismiss();
      await save(draft);
    } catch (cause) {
      onFailure(cause);
    } finally {
      saving.current = false;
      setIsSubmitting(false);
    }
  };
  return {isSubmitting, onSubmit, submitHandlerRef};
}
