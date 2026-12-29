import React from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import {ActivitiesView} from '../src/product/activities';
import {
  createPreviewFixture,
  previewNow,
  type PreviewScenario,
} from './activityPhasesPreviewFixture';
import './styles.css';

const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
const scenario = (params.get('scenario') ?? 'late-low') as PreviewScenario;
const {activities, dataSource, entries} = createPreviewFixture(scenario);
const now = () => previewNow;
const styles = StyleSheet.create({root: {height: '100%'}});

createRoot(document.getElementById('root')!).render(
  <View style={styles.root}>
    <div style={bannerStyle()}>
      {locale === 'he'
        ? 'תצוגת פיתוח · נתוני דמה בלבד'
        : 'Development preview · Synthetic data only'}
    </div>
    <ActivitiesView
      locale={locale}
      now={now}
      outcomeDataSource={dataSource}
      workspace={activities}
      {...(params.get('screen') === 'new'
        ? {}
        : {focusedActivityId: entries[0]!.id})}
    />
  </View>,
);

function bannerStyle(): React.CSSProperties {
  return {
    padding: '6px 12px',
    textAlign: 'center',
    color: '#627A8C',
    fontSize: 11,
    background: '#EAF1F8',
  };
}
