import {Platform} from 'react-native';

/** Called only on an explicit copy gesture. Never inspect clipboard contents. */
export async function copyChatText(text: string): Promise<void> {
  if (!text) {
    throw new Error('Empty chat text');
  }
  if (Platform.OS === 'web') {
    await navigator.clipboard.writeText(text);
  } else {
    // Keep the native module out of the browser bundle.
    const clipboard = require('@react-native-clipboard/clipboard').default;
    clipboard.setString(text);
  }
}
