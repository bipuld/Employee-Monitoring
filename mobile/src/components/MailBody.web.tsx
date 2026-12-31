/** An email in a closed box: no scripts, no way into the app. */
export const MailBody = ({ html }: { html: string }) => (
  <iframe title="Email" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={html} style={{ flex: 1, border: 0, width: '100%', height: '100%', background: '#FFFFFF', colorScheme: 'light' }} />
);
