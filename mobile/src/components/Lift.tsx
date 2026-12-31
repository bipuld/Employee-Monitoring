import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, View, type StyleProp, type ViewStyle } from 'react-native';

interface Props { children: ReactNode | ((lifted: boolean) => ReactNode); style?: StyleProp<ViewStyle>; offset?: number }

/**
 * Keeps its content above the keyboard. Android draws apps behind the keyboard and no longer makes the
 * window smaller, so the part that the keyboard covers is measured here. `offset` is the header height, for iOS.
 */
export function Lift({ children, style, offset = 0 }: Props) {
  const box = useRef<ComponentRef<typeof View>>(null);
  const [lift, setLift] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const shown = Keyboard.addListener('keyboardDidShow', ({ endCoordinates }) => {
      setOpen(true);
      if (Platform.OS === 'android') box.current?.measureInWindow((_x, y, _width, height) => setLift(Math.max(0, Math.round(y + height - endCoordinates.screenY))));
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      setOpen(false);
      setLift(0);
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const inside = typeof children === 'function' ? children(open) : children;
  if (Platform.OS === 'ios') return <KeyboardAvoidingView style={style} behavior="padding" keyboardVerticalOffset={offset}>{inside}</KeyboardAvoidingView>;
  // The wrapper keeps its size, so measuring gives the same answer while the content is lifted.
  return <View ref={box} collapsable={false} style={[style, { paddingBottom: lift }]}>{inside}</View>;
}
