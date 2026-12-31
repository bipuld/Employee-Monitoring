import { Linking } from 'react-native';
import { WebView } from 'react-native-webview';

/** An email in a closed box: no scripts, no way into the app. Links open in the browser of the phone. */
export const MailBody = ({ html }: { html: string }) => (
  <WebView
    source={{ html: `<meta name="viewport" content="width=device-width, initial-scale=1">${html}` }} originWhitelist={['*']} javaScriptEnabled={false} domStorageEnabled={false} allowFileAccess={false} incognito
    style={{ flex: 1, backgroundColor: '#FFFFFF' }}
    onShouldStartLoadWithRequest={({ url }) => {
      if (url === 'about:blank' || url.startsWith('about:srcdoc')) return true;
      if (/^(https?:|mailto:)/.test(url)) void Linking.openURL(url);
      return false;
    }}
  />
);
