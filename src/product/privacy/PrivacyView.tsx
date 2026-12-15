import React, {useRef, useState} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  PRIVACY_POLICY,
  PRIVACY_POLICY_VERSION,
  type PrivacyRuntime,
} from '../../modules/privacy';
import type {DestinationLocale} from '../destinations';

type PrivacyOperation = 'save' | 'continueLocally' | 'delete' | 'reauthenticate';

export const PrivacyView = ({
  locale,
  runtime,
  readOnly = false,
}: {
  readonly locale: DestinationLocale;
  readonly runtime: PrivacyRuntime;
  readonly readOnly?: boolean;
}) => {
  const he = locale === 'he';
  const android = Platform.OS === 'android';
  const [cloud, setCloud] = useState(runtime.consent?.cloudSync ?? false);
  const [ai, setAi] = useState(runtime.consent?.aiProcessing ?? false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<{
    message: string;
    operation: PrivacyOperation;
    code: string | undefined;
  }>();
  const errorMessage = (operation: PrivacyOperation, code?: string) => {
    if (operation === 'delete' && code === 'local_cleanup_account_changed') {
      return he
        ? 'המחיקה בענן הושלמה. יש להתנתק מהחשבון הנוכחי ואז לנסות שוב כדי להשלים את הניקוי במכשיר.'
        : 'Cloud deletion finished. Sign out of the current account, then retry to finish clearing this device.';
    }
    if (code === 'recent_auth_required') {
      if (operation === 'delete') {
        return he
          ? 'יש להתחבר מחדש עם Google ואז לנסות למחוק שוב. שום הצלחה לא אושרה.'
          : 'Sign in again with Google, then retry deletion. Completion has not been confirmed.';
      }
      return he
        ? 'יש להתחבר מחדש עם Google ואז לנסות לשמור שוב.'
        : 'Sign in again with Google, then try saving again.';
    }
    if (operation === 'delete') {
      return he
        ? 'המחיקה לא הושלמה. אפשר לנסות שוב. אם המחיקה התחילה, השיתוף נשאר חסום עד להשלמתה.'
        : 'Deletion did not complete. Try again. If deletion started, sharing stays blocked until it finishes.';
    }
    if (operation === 'continueLocally') {
      return he
        ? 'שמירת הבחירה במכשיר לא הושלמה. אפשר לנסות שוב.'
        : 'The choice could not be saved on this device. Try again.';
    }
    if (operation === 'reauthenticate') {
      return he
        ? 'החיבור עם Google לא הושלם. אפשר לנסות שוב.'
        : 'Google sign-in did not complete. Try again.';
    }
    return he
      ? 'שמירת הבחירות לא הושלמה. אפשר לנסות שוב.'
      : 'Your choices could not be saved. Try again.';
  };
  const act = async (
    operation: PrivacyOperation,
    action: () => Promise<void>,
  ) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (reason) {
      const code = (reason as {code?: string})?.code;
      setError({message: errorMessage(operation, code), operation, code});
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const button = (
    id: string,
    label: string,
    action: () => void,
    checked?: boolean,
  ) => (
    <Pressable
      key={id}
      testID={id}
      accessibilityRole={checked === undefined ? 'button' : 'checkbox'}
      accessibilityState={{
        disabled: busy,
        ...(checked === undefined ? {} : {checked}),
      }}
      disabled={busy}
      onPress={() => {
        // Native taps can arrive before React commits the disabled state.
        if (inFlight.current) {
          return;
        }
        return action();
      }}
      style={styles.button}>
      <Text style={styles.label}>
        {checked === undefined ? '' : checked ? '☑ ' : '☐ '}
        {label}
      </Text>
    </Pressable>
  );
  const closeButton = runtime.onClose
    ? button(
        'privacy-close',
        readOnly
          ? he
            ? 'סגירה'
            : 'Close'
          : he
          ? 'חזרה לאפליקציה'
          : 'Return to the app',
        runtime.onClose,
      )
    : null;
  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      testID="privacy-view">
      <Text accessibilityRole="header" style={[styles.title, he && styles.rtl]}>
        {he ? 'פרטיות והמידע שלך' : 'Privacy and your data'}
      </Text>
      <Text style={[styles.body, he && styles.rtl]}>
        {he
          ? `גרסת הסכמה: ${runtime.consent?.policyVersion ?? 'טרם ניתנה'}`
          : `Consent version: ${runtime.consent?.policyVersion ?? 'not given'}`}
      </Text>
      {PRIVACY_POLICY[locale].map((paragraph, index) => (
        <Text key={index} style={[styles.body, he && styles.rtl]}>
          {paragraph}
        </Text>
      ))}
      <Text testID="privacy-chat-sources" style={[styles.body, he && styles.rtl]}>
        {he
          ? 'בצ׳אט אפשר לאשר חיפוש נפרד באינטרנט. רק מילות החיפוש שאישרת נשלחות דרך OpenAI לספקי החיפוש. כשמוסיפים מקור מידע ציבורי, השרת קורא את הכתובת שנשמרה ללא פרטי החשבון או השיחה ומשתף את התוצאה המסוננת עם OpenAI. אפשר להסיר מקורות ולכבות חיפוש בתפריט הצ׳אט.'
          : 'Each web search in chat requires approval. Only the approved keywords are submitted for research through OpenAI and its search providers. For a public data source you add, our server reads the saved URL without sending your account or chat to that source. Filtered results are shared with OpenAI. Remove sources or turn off search in the chat menu.'}
      </Text>
      {android ? (
        <Text
          testID="privacy-meal-widget"
          style={[styles.body, he && styles.rtl]}>
          {he
            ? 'הווידג׳ט ״פעולות אחרונות״ שומר במכשיר דיווחי מיץ וארוחות וקריאות חיישן להשוואה. הסנכרון ל־Nightscout כבוי כברירת מחדל. בהגדרות הווידג׳ט אפשר להפעיל ולכבות אותו לכל אתר בנפרד, ללא תלות בהגדרות הענן וה־AI. לאחר ההפעלה, דיווחים חדשים נשלחים ישירות לאתר שבחרת וכוללים את סוג המזון, השעה, כמות הפחמימות וזמן הספיגה המשוער. דיווחים קודמים נשלחים רק בבחירה ידנית. הווידג׳ט אינו שולח פקודות שליטה מרחוק. מחיקת חשבון ShaniDms מנקה את נתוני הווידג׳ט מהמכשיר הזה. העותקים ב־Nightscout נשארים באתר.'
            : 'The Recent meals widget stores juice and meal reports and selected sensor readings on this device for comparison. Nightscout sync is off by default. Turn it on or off per site in the widget settings, separately from cloud and AI choices. Once enabled, the widget sends new reports directly to the selected site with food type, time, carbs and estimated absorption time. Older reports require manual selection. The widget sends no remote commands. Deleting your ShaniDms account clears widget data from this device. Copies in Nightscout stay there.'}
        </Text>
      ) : null}
      {!readOnly ? (
        <>
          {button(
            'privacy-cloud-choice',
            he
              ? 'אני מסכים/ה לסנכרון בענן Google Firebase ולשימוש בשרת ShaniDms'
              : 'I agree to Google Firebase cloud sync and the ShaniDms server',
            () => {
              setCloud(!cloud);
              if (cloud) {
                setAi(false);
              }
            },
            cloud,
          )}
          {button(
            'privacy-ai-choice',
            he
              ? 'אני מסכים/ה בנפרד לשליחת המידע המתואר ל־OpenAI לצורך בקשות AI (דורש גם הסכמת ענן)'
              : 'I separately agree to send the described data to OpenAI for AI requests (cloud consent is also required)',
            () => {
              if (cloud) {
                setAi(!ai);
              }
            },
            ai,
          )}
          {button(
            'privacy-save',
            he ? 'שמירה והמשך לאפליקציה' : 'Save and continue to the app',
            () => act('save', () => runtime.saveConsent(cloud, ai)),
          )}
          {busy ? <ActivityIndicator testID="privacy-busy" /> : null}
          {error ? (
            <Text
              accessibilityRole="alert"
              style={styles.error}
              testID="privacy-error">
              {error.message}
            </Text>
          ) : null}
          {error &&
          runtime.reauthenticate &&
          (error.code === 'recent_auth_required' ||
            (error.operation === 'delete' &&
              error.code === 'local_cleanup_account_changed'))
            ? button(
                'privacy-reauthenticate',
                error.code === 'local_cleanup_account_changed'
                  ? he
                    ? 'התנתקות לצורך ניקוי המכשיר'
                    : 'Sign out to finish device cleanup'
                  : he
                  ? 'חיבור מחדש עם Google'
                  : 'Sign in again with Google',
                () => act('reauthenticate', runtime.reauthenticate!),
              )
            : null}
          {runtime.continueLocally
            ? button(
                'privacy-continue-locally',
                he ? 'המשך ללא סנכרון ענן' : 'Continue without cloud sync',
                () =>
                  act('continueLocally', async () => {
                    await runtime.continueLocally!();
                    setCloud(false);
                    setAi(false);
                  }),
              )
            : null}
          <Text style={[styles.body, he && styles.rtl]}>
            {runtime.continueLocally
              ? he
                ? 'אפשר להמשיך במכשיר הזה ללא סנכרון ענן וללא AI. בחירות הענן יעודכנו רק לאחר שמירה מוצלחת.'
                : 'You can continue on this device without cloud sync or AI. Cloud choices update only after a successful save.'
              : he
              ? 'לשימוש מקומי בלבד, השאירו את שתי האפשרויות ללא סימון. אין צורך בהסכמה ל־AI כדי להציג ולבדוק נתונים.'
              : 'For local use only, leave both choices unchecked. AI consent is not needed to display and review data.'}
          </Text>
          {closeButton}
          {runtime.consent !== null
            ? button(
                'privacy-revoke',
                android
                  ? he
                    ? 'ביטול סנכרון הענן והשיתוף עם AI'
                    : 'Stop cloud sync and AI sharing'
                  : he
                  ? 'ביטול כל השיתוף החדש'
                  : 'Withdraw all new sharing',
                () => act('save', () => runtime.saveConsent(false, false)),
              )
            : null}
          <View style={styles.danger}>
            <Text style={[styles.title, he && styles.rtl]}>
              {he ? 'מחיקת חשבון ונתונים' : 'Delete account and data'}
            </Text>
            <Text style={[styles.body, he && styles.rtl]}>
              {he
                ? 'מחיקה לצמיתות של חשבון ShaniDms, הנתונים בענן, התמונות ומפתחות החיבור, ושל המידע המקומי במכשיר הזה. תידרש כניסה עדכנית עם Google. הפעולה אינה מוחקת את Nightscout או את חשבון Google. מידע של חשבונות אחרים במכשיר עשוי להישאר.'
                : 'Permanently delete your ShaniDms account, cloud records, images, connection keys, and local data on this device. Recent Google sign-in is required. Nightscout and your Google account are kept. Other accounts’ data on this device may remain.'}
            </Text>
            {confirmDelete ? (
              <>
                <Text style={[styles.body, he && styles.rtl]}>
                  {he
                    ? 'לא ניתן לשחזר את הנתונים. לאשר מחיקה לצמיתות?'
                    : 'These data cannot be restored. Confirm permanent deletion?'}
                </Text>
                {button(
                  'privacy-confirm-delete',
                  he ? 'כן, למחוק לצמיתות' : 'Yes, permanently delete',
                  () => act('delete', runtime.deleteAccount),
                )}
                {button('privacy-cancel-delete', he ? 'ביטול' : 'Cancel', () =>
                  setConfirmDelete(false),
                )}
              </>
            ) : (
              button(
                'privacy-delete',
                he ? 'מחיקת החשבון והנתונים שלי' : 'Delete my account and data',
                () => setConfirmDelete(true),
              )
            )}
          </View>
        </>
      ) : null}
      <Text style={[styles.body, he && styles.rtl]}>
        {PRIVACY_POLICY_VERSION}
      </Text>
      {readOnly ? closeButton : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#F5F7FA'},
  content: {padding: 24, gap: 12},
  title: {fontSize: 22, fontWeight: '700', color: '#17324D'},
  body: {fontSize: 16, lineHeight: 24, color: '#17324D'},
  rtl: {textAlign: 'right', writingDirection: 'rtl'},
  button: {padding: 14, borderRadius: 10, backgroundColor: '#E0ECF6'},
  label: {fontSize: 16, color: '#14558A'},
  danger: {
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#B63A3A',
    borderRadius: 10,
  },
  error: {color: '#B63A3A', fontSize: 16},
});
