import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View,
  type StyleProp, type TextInputProps, type TextProps, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSession } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { usePerson } from '@/lib/queries';
import { tileOf, useColors, type Colors } from '@/lib/theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];
export const Icon = ({ name, size = 22, color }: { name: IconName; size?: number; color?: string }) => {
  const c = useColors();
  return <MaterialCommunityIcons name={name} size={size} color={color ?? c.ink} />;
};

type Weight = 400 | 600 | 800;
const nepali = /[\u0900-\u097F]/;
interface Words extends TextProps { size?: number; weight?: Weight; tone?: keyof Omit<Colors, 'dark'>; color?: string }
export function Txt({ size = 15.5, weight = 400, tone = 'ink', color, style, children, ...rest }: Words) {
  const c = useColors();
  const words = Array.isArray(children) ? children.join('') : String(children ?? '');
  const family = nepali.test(words) ? `Mukta${weight === 400 ? 400 : 700}` : `Onest${size > 22 && weight === 800 ? 600 : weight}`;
  return <Text {...rest} style={[{ fontFamily: family, fontSize: size, lineHeight: Math.round(size * 1.38), color: color ?? c[tone], ...(size > 22 && { letterSpacing: -size * 0.025, lineHeight: Math.round(size * 1.18) }) }, style]}>{children}</Text>;
}

export function Button({ title, icon, kind = 'plain', onPress, busy, disabled, small, style }: {
  title: string; icon?: IconName; kind?: 'main' | 'plain' | 'bad' | 'quiet'; onPress: () => void; busy?: boolean; disabled?: boolean; small?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const [back, front] = { main: [c.sun, c.onSun], plain: [c.card, c.ink], bad: [c.badSoft, c.bad], quiet: ['transparent', c.soft] }[kind];
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [s.button, small && s.small, { backgroundColor: back, borderColor: kind === 'plain' ? c.line : 'transparent', opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }, style]}
    >
      {busy ? <ActivityIndicator size="small" color={front} /> : icon && <Icon name={icon} size={small ? 17 : 20} color={front} />}
      <Txt weight={600} size={small ? 14 : 16} color={front}>{title}</Txt>
    </Pressable>
  );
}
export function IconButton({ icon, label, onPress, color, back, size = 44, count }: { icon: IconName; label: string; onPress: () => void; color?: string; back?: string; size?: number; count?: number }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={count ? `${label}, ${count} new` : label} onPress={onPress} hitSlop={4} style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: back, opacity: pressed ? 0.6 : 1 }]}>
      <Icon name={icon} size={size * 0.52} color={color} />
      {!!count && <View style={[s.count, { backgroundColor: c.bad, borderColor: c.page }]}><Txt size={11} weight={600} color={c.dark ? '#14171A' : '#FFFFFF'}>{count > 99 ? '99+' : count}</Txt></View>}
    </Pressable>
  );
}

export function Field({ label, hint, error, style, ...input }: TextInputProps & { label?: string; hint?: string; error?: string }) {
  const c = useColors();
  const [on, setOn] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      {label && <Txt weight={600} size={14.5}>{label}</Txt>}
      <TextInput
        accessibilityLabel={label ?? input.placeholder} placeholderTextColor={c.soft} {...input}
        onFocus={(e) => { setOn(true); input.onFocus?.(e); }} onBlur={(e) => { setOn(false); input.onBlur?.(e); }}
        style={[s.input, { backgroundColor: c.card, color: c.ink, borderColor: error ? c.bad : on ? c.ink : c.line }, input.multiline && { minHeight: 92, textAlignVertical: 'top', paddingTop: 13 }, style]}
      />
      {error ? <Wrong>{error}</Wrong> : hint ? <Txt size={13.5} tone="soft">{hint}</Txt> : null}
    </View>
  );
}
export const Wrong = ({ children }: { children?: string }) => (children ? <Txt size={14} tone="bad" accessibilityRole="alert">{children}</Txt> : null);

export interface Choice<T> { value: T; label: string; icon?: IconName; hint?: string }
/** A few choices beside each other. */
export function Pick<T extends string | number>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: Choice<T>[] }) {
  const c = useColors();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={s.pick}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => onChange(o.value)} style={[s.pickOne, { backgroundColor: on ? c.ink : c.card }]}>
            {o.icon && <Icon name={o.icon} size={17} color={on ? c.page : c.soft} />}
            <Txt size={14} weight={600} numberOfLines={1} color={on ? c.page : c.soft}>{o.label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}
/** Many choices, in a sheet from below. */
export function Select<T extends string | number>({ label, value, onChange, options, empty = 'Choose', disabled, find }: {
  label: string; value: T | null; onChange: (v: T) => void; options: Choice<T>[]; empty?: string; disabled?: boolean; find?: boolean;
}) {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const now = options.find((o) => o.value === value);
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : options;
  const close = () => { setOpen(false); setQ(''); };
  return (
    <View style={{ gap: 6, opacity: disabled ? 0.5 : 1 }}>
      <Txt weight={600} size={14.5}>{label}</Txt>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${now?.label ?? empty}`} disabled={disabled} onPress={() => setOpen(true)} style={[s.input, s.row, { backgroundColor: c.card, borderColor: c.line }]}>
        {now?.icon && <Icon name={now.icon} size={19} />}
        <Txt style={{ flex: 1 }} numberOfLines={1} tone={now ? 'ink' : 'soft'}>{now?.label ?? empty}</Txt>
        <Icon name="chevron-down" size={20} color={c.soft} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <Pressable accessibilityLabel="Close" style={s.shade} onPress={close} />
        <View style={[s.sheet, { backgroundColor: c.card, paddingBottom: edge.bottom + 12 }]}>
          <Txt weight={800} size={20} style={{ padding: 18, paddingBottom: 10 }}>{label}</Txt>
          {find && <View style={{ paddingHorizontal: 18, paddingBottom: 8 }}><Field placeholder="Search" value={q} onChangeText={setQ} autoCorrect={false} /></View>}
          <ScrollView keyboardShouldPersistTaps="handled">
            {shown.map((o) => (
              <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ checked: o.value === value }} onPress={() => { onChange(o.value); close(); }} style={({ pressed }) => [s.option, pressed && { backgroundColor: c.lift }]}>
                {o.icon && <Icon name={o.icon} size={21} />}
                <View style={{ flex: 1 }}><Txt weight={o.value === value ? 600 : 400}>{o.label}</Txt>{o.hint && <Txt size={13.5} tone="soft">{o.hint}</Txt>}</View>
                {o.value === value && <Icon name="check" size={20} />}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
export function SwitchRow({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  const c = useColors();
  return (
    <View style={[s.row, { gap: 14, minHeight: 48 }]}>
      <View style={{ flex: 1 }}><Txt weight={600}>{label}</Txt>{hint && <Txt size={13.5} tone="soft">{hint}</Txt>}</View>
      <Switch accessibilityLabel={label} value={on} onValueChange={onChange} trackColor={{ true: '#1C8A4C', false: c.dark ? '#444B53' : '#C5CBD2' }} thumbColor="#FFFFFF" {...(Platform.OS === 'web' && { activeThumbColor: '#FFFFFF' })} />
    </View>
  );
}
export function Chip({ label, on, onPress }: { label: string; on?: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!on }} onPress={onPress} style={({ pressed }) => [s.chip, { backgroundColor: on ? c.ink : c.card, borderColor: on ? c.ink : c.line, opacity: pressed ? 0.7 : 1 }]}>
      <Txt size={14} weight={600} color={on ? c.page : c.ink}>{label}</Txt>
    </Pressable>
  );
}

export function Face({ name, photo, size = 40, online }: { name: string; photo?: string; size?: number; online?: boolean }) {
  const c = useColors();
  const [back, front] = tileOf(name);
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
  return (
    <View style={{ width: size, height: size }}>
      {photo ? <Image accessibilityIgnoresInvertColors source={{ uri: API_URL + photo }} style={{ width: size, height: size, borderRadius: size / 2 }} />
        : <View style={{ flex: 1, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: back }}><Txt weight={600} size={size * 0.36} color={front}>{letters}</Txt></View>}
      {online && <View style={{ position: 'absolute', right: -1, bottom: -1, width: Math.max(11, size * 0.27), height: Math.max(11, size * 0.27), borderRadius: 20, backgroundColor: '#2BB36B', borderWidth: 2, borderColor: c.card }} />}
    </View>
  );
}
export function Who({ id, name = '', size = 26, dot }: { id: number | null; name?: string; size?: number; dot?: boolean }) {
  const p = usePerson(id);
  return <Face name={p?.name ?? (name || '?')} photo={p?.photo} size={size} online={dot && p?.online} />;
}

export const Card = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => {
  const c = useColors();
  return <View style={[s.card, { backgroundColor: c.card }, style]}>{children}</View>;
};
export const Title = ({ children, tone }: { children: string; tone?: 'bad' }) => <Txt weight={600} size={15} tone={tone ?? 'soft'} accessibilityRole="header" style={{ marginBottom: 9, marginLeft: 2 }}>{children}</Txt>;
export const Section = ({ title, tone, children }: { title: string; tone?: 'bad'; children: ReactNode }) => <View><Title tone={tone}>{title}</Title>{children}</View>;

export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: string }) {
  const c = useColors();
  return (
    <View style={{ alignItems: 'center', paddingVertical: 44, paddingHorizontal: 24, gap: 6 }}>
      <Icon name={icon} size={38} color={c.soft} />
      <Txt weight={600} size={17} style={{ textAlign: 'center', marginTop: 6 }}>{title}</Txt>
      {children && <Txt tone="soft" style={{ textAlign: 'center' }}>{children}</Txt>}
    </View>
  );
}
export const Loading = () => <ActivityIndicator accessibilityLabel="Loading" style={{ paddingVertical: 48 }} color={useColors().soft} />;
export const Trouble = ({ retry }: { retry: () => void }) => (
  <View style={{ alignItems: 'center', gap: 14, paddingVertical: 36 }}>
    <Txt tone="soft" style={{ textAlign: 'center' }}>This could not be loaded. Check your internet.</Txt>
    <Button small icon="refresh" title="Try again" onPress={retry} />
  </View>
);

/** The body of a screen: scrolls, refreshes when pulled, keeps clear of the keyboard and stays readable on a tablet. */
export function Body({ children, refresh, foot, gap = 22 }: { children: ReactNode; refresh?: () => Promise<unknown>; foot?: ReactNode; gap?: number }) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.page }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <ScrollView
        keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 18, paddingBottom: 40, gap, width: '100%', maxWidth: 720, alignSelf: 'center' }}
        refreshControl={refresh ? <RefreshControl refreshing={busy} tintColor={c.soft} onRefresh={() => { setBusy(true); void refresh().finally(() => setBusy(false)); }} /> : undefined}
      >
        {children}
      </ScrollView>
      {foot}
    </KeyboardAvoidingView>
  );
}
/** The mark of the product. */
export const Mark = ({ size = 40 }: { size?: number }) => <Image accessibilityLabel="Staff Management System" source={require('../../assets/icon.png')} style={{ width: size, height: size, borderRadius: size * 0.27 }} />;

/** The logo of the company, on white because most are drawn for paper. */
export function Logo({ size = 40 }: { size?: number }) {
  const logo = useSession((x) => x.user?.company_logo);
  if (!logo) return <Mark size={size} />;
  return <View style={{ width: size, height: size, borderRadius: size * 0.27, backgroundColor: '#FFFFFF', padding: size * 0.09 }}><Image accessibilityLabel="Company logo" source={{ uri: API_URL + logo }} resizeMode="contain" style={{ flex: 1 }} /></View>;
}

export const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 52, paddingHorizontal: 20, borderRadius: 26, borderWidth: 1 },
  small: { minHeight: 40, paddingHorizontal: 15, borderRadius: 20 },
  input: { minHeight: 52, borderRadius: 18, borderWidth: 1.5, paddingHorizontal: 15, fontFamily: 'Onest400', fontSize: 16, ...(Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)) },
  pick: { flexDirection: 'row', gap: 6 },
  pickOne: { flex: 1, minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 22, paddingHorizontal: 6 },
  chip: { minHeight: 38, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 19, borderWidth: 1 },
  card: { borderRadius: 26, padding: 18, gap: 14 },
  count: { position: 'absolute', top: 2, right: 0, minWidth: 19, height: 19, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  shade: { flex: 1, backgroundColor: 'rgba(8,10,12,0.5)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '78%', borderTopLeftRadius: 26, borderTopRightRadius: 26 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 13, minHeight: 52, paddingHorizontal: 18, paddingVertical: 8 },
});
