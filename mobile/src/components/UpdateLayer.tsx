import { useEffect } from 'react';
import { Modal, View } from 'react-native';

import { getUpdate, later, useUpdate, watchUpdates } from '@/lib/update';
import { useColors } from '@/lib/theme';
import { Button, Mark, Txt } from './ui';

/** "Update available", over whatever is open. */
export function UpdateLayer() {
  const c = useColors();
  const { newer, hidden } = useUpdate();
  useEffect(watchUpdates, []);
  if (!newer || hidden) return null;
  return (
    <Modal transparent animationType="fade" onRequestClose={later}>
      <View style={{ flex: 1, backgroundColor: 'rgba(8,12,20,0.6)', justifyContent: 'center', padding: 24 }}>
        <View accessibilityRole="alert" style={{ width: '100%', maxWidth: 420, alignSelf: 'center', backgroundColor: c.card, borderRadius: 28, padding: 24, gap: 14 }}>
          <Mark size={48} />
          <Txt size={24} weight={800}>Update available</Txt>
          <Txt tone="soft">{`Version ${newer.version} is ready. Download it, open the file and press Update. You stay signed in.`}</Txt>
          <Button kind="main" icon="download" title="Update now" onPress={() => { void getUpdate(); later(); }} />
          <Button kind="quiet" title="Later" onPress={later} />
        </View>
      </View>
    </Modal>
  );
}
