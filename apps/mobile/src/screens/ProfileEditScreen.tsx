import { useLanguage } from '@/i18n/useLanguage';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { type NativeStackNavigationProp } from '@react-navigation/native-stack';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { DATING_ENABLED } from '@/constants/app';

import type { Gender, SexualOrientation } from '@g88/shared';
import {
  GENDERS,
  GENDER_LABELS,
  ORIENTATION_LABELS,
  SEXUAL_ORIENTATIONS,
} from '@g88/shared';
import type { AccountStackParamList } from '@/navigation/stacks';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { INTEREST_OPTIONS } from '@/features/profile/interestOptions';
import { PURPOSE_OPTIONS } from '@/features/profile/goalOptions';
import {
  CITY_OPTIONS,
  COUNTRY_OPTIONS,
  NATIONALITY_OPTIONS,
  countryName,
  resolveCountry,
} from '@/features/profile/profileReferenceData';
import { updateProfile } from '@/features/profile/profileSlice';
import { openRootScreen } from '@/navigation/openRootScreen';
import { ScreenHeader } from '@/components/ScreenHeader';
import { FormField } from '@/components/FormField';
import { ProfileDatePicker, formatProfileDate } from '@/components/Profile/ProfileDatePicker';
import {
  ProfileSearchPicker,
  type ProfileSearchOption,
} from '@/components/Profile/ProfileSearchPicker';
import { useFieldErrors } from '@/hooks/useFieldErrors';
import { fontSize, spacing, radius, useAppTheme, type ThemeColors } from '@/theme';

type Nav = NativeStackNavigationProp<AccountStackParamList>;
type EditRoute = RouteProp<AccountStackParamList, 'ProfileEdit'>;
type FieldKey = 'displayName' | 'dateOfBirth';
type PickerKind = 'city' | 'country' | 'nationality' | null;

function isAdult(isoDate: string): boolean {
  const dob = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(dob.getTime())) return false;
  const today = new Date();
  let years = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) years -= 1;
  return years >= 18;
}

function ChipRow<T extends string>({ options, labels, value, onChange }: {
  options: readonly T[];
  labels: Record<T, string>;
  value: T | null;
  onChange: (v: T | null) => void;
}): React.JSX.Element {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={styles.chipRow}>
      {options.map((opt) => {
        const selected = value === opt;
        return (
          <TouchableOpacity
            key={opt}
            style={[styles.chip, selected ? styles.chipOn : undefined]}
            onPress={() => onChange(selected ? null : opt)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
          >
            <Text style={[styles.chipText, selected ? styles.chipTextOn : undefined]}>{labels[opt]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function MultiSelectOptions({
  options,
  selected,
  onToggle,
}: {
  options: ReadonlyArray<{ value: string; label: string; icon: string }>;
  selected: string[];
  onToggle: (value: string) => void;
}): React.JSX.Element {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  return (
    <View style={styles.choiceGrid}>
      {options.map((option) => {
        const on = selected.includes(option.value);
        return (
          <TouchableOpacity
            key={option.value}
            style={[styles.choiceChip, on && styles.choiceChipOn]}
            onPress={() => onToggle(option.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            <Text style={styles.choiceIcon}>{option.icon}</Text>
            <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{option.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function VisibilityLine({
  label,
  value,
  onChange,
  sensitive = false,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  sensitive?: boolean;
}): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const switchTrack = { false: colors.borderStrong, true: colors.primaryTrack };
  return (
    <View style={styles.visibilityLine}>
      <Icon name={value ? 'eye-outline' : 'lock-outline'} size={16} color={value ? colors.primary : colors.textMuted} />
      <Text style={styles.visibilityContext}>{label}</Text>
      <Text style={[styles.visibilityState, value && styles.visibilityStateOn]}>{value ? translate("Public") : translate("Private")}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={switchTrack}
        thumbColor={value ? colors.primary : colors.textFaint}
        accessibilityLabel={`${label}: ${value ? 'public' : 'private'}`}
      />
      {sensitive && !value ? <Text style={styles.sensitiveDefault}>{translate("Default")}</Text> : null}
    </View>
  );
}

function PickerField({
  label,
  value,
  placeholder,
  onPress,
  testID,
}: {
  label: string;
  value: string;
  placeholder: string;
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <TouchableOpacity
      style={styles.pickerField}
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value || placeholder}`}
    >
      <View style={styles.pickerFieldTextWrap}>
        <Text style={styles.pickerFieldLabel}>{label}</Text>
        <Text style={[styles.pickerFieldValue, !value && styles.pickerFieldPlaceholder]} numberOfLines={1}>{value || placeholder}</Text>
      </View>
      <Icon name="chevron-down" size={20} color={colors.textMuted} />
    </TouchableOpacity>
  );
}

export function ProfileEditScreen(): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const navigation = useNavigation<Nav>();
  const dispatch = useAppDispatch();
  const profile = useAppSelector((s) => s.profile.profile);
  const loading = useAppSelector((s) => s.profile.loading);
  const error = useAppSelector((s) => s.profile.error);

  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [occupation, setOccupation] = useState(profile?.occupation ?? '');
  const [showOccupation, setShowOccupation] = useState(profile?.showOccupation ?? true);
  const [interests, setInterests] = useState<string[]>(profile?.interests ?? []);
  const [goals, setGoals] = useState<string[]>(profile?.goals ?? []);
  const [dateOfBirth, setDateOfBirth] = useState(profile?.dateOfBirth ?? '');
  const [hometownCity, setHometownCity] = useState(profile?.hometownCity ?? '');
  const [hometownCountry, setHometownCountry] = useState(resolveCountry(profile?.hometownCountry)?.code ?? profile?.hometownCountry ?? '');
  const [showAge, setShowAge] = useState(profile?.showAge ?? true);
  const [showHometown, setShowHometown] = useState(profile?.showHometown ?? true);
  const [gender, setGender] = useState<Gender | null>(profile?.gender ?? null);
  const [genderSelfDescribe, setGenderSelfDescribe] = useState(profile?.genderSelfDescribe ?? '');
  const [sexualOrientation, setSexualOrientation] = useState<SexualOrientation | null>(profile?.sexualOrientation ?? null);
  const [orientationSelfDescribe, setOrientationSelfDescribe] = useState(profile?.orientationSelfDescribe ?? '');
  const [nationality, setNationality] = useState(profile?.nationality ?? '');
  const [showGender, setShowGender] = useState(profile?.showGender ?? true);
  const [showOrientation, setShowOrientation] = useState(profile?.showOrientation ?? false);
  const [showNationality, setShowNationality] = useState(profile?.showNationality ?? true);
  const [openToDating, setOpenToDating] = useState(profile?.openToDating ?? false);
  const [seekingGenders, setSeekingGenders] = useState<Gender[]>(profile?.seekingGenders ?? []);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [pickerKind, setPickerKind] = useState<PickerKind>(null);
  const { errors, setErrors, clear } = useFieldErrors<FieldKey>();
  const bioRef = useRef<TextInput>(null);
  const scrollRef = useRef<ScrollView>(null);
  const datingYRef = useRef(0);
  const route = useRoute<EditRoute>();
  const focus = route.params?.focus;
  const switchTrack = { false: colors.borderStrong, true: colors.primaryTrack };

  useEffect(() => {
    if (focus !== 'dating' || !DATING_ENABLED) return;
    const t = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(0, datingYRef.current - 16), animated: true });
    }, 120);
    return () => clearTimeout(t);
  }, [focus]);

  const toggle = (setter: React.Dispatch<React.SetStateAction<string[]>>, value: string): void => {
    setter((current) => current.includes(value) ? current.filter((item) => item !== value) : [...current, value]);
  };

  const save = async (): Promise<void> => {
    const next: Partial<Record<FieldKey, string>> = {};
    if (!displayName.trim()) next.displayName = 'Display name is required.';
    const dob = dateOfBirth.trim();
    if (dob && !isAdult(dob)) next.dateOfBirth = 'You must be at least 18 years old.';
    if (Object.keys(next).length > 0) {
      setErrors(next);
      return;
    }

    setErrors({});
    const result = await dispatch(updateProfile({
      displayName: displayName.trim(),
      bio: bio.trim(),
      occupation: occupation.trim() || null,
      showOccupation,
      interests,
      goals,
      dateOfBirth: dob || null,
      hometownCity: hometownCity.trim() || null,
      hometownCountry: hometownCountry.trim() || null,
      showAge,
      showHometown,
      gender,
      genderSelfDescribe: gender === 'self_describe' ? genderSelfDescribe.trim() || null : null,
      sexualOrientation,
      orientationSelfDescribe: sexualOrientation === 'self_describe' ? orientationSelfDescribe.trim() || null : null,
      nationality: nationality.trim() || null,
      showGender,
      showOrientation,
      showNationality,
      ...(DATING_ENABLED ? { openToDating, seekingGenders } : {}),
    }));
    if (updateProfile.fulfilled.match(result)) navigation.goBack();
  };

  const themedSwitch = (value: boolean, onValueChange: (value: boolean) => void): React.JSX.Element => (
    <Switch value={value} onValueChange={onValueChange} trackColor={switchTrack} thumbColor={value ? colors.primary : colors.textFaint} />
  );

  const cityOptions = useMemo<ProfileSearchOption[]>(() => CITY_OPTIONS.map((option) => ({
    value: `${option.city}::${option.countryCode}`,
    label: option.city,
    meta: countryName(option.countryCode),
    searchText: option.countryCode,
  })), []);

  const countryOptions = useMemo<ProfileSearchOption[]>(() => COUNTRY_OPTIONS.map((option) => ({
    value: option.code,
    label: option.name,
    meta: option.code,
  })), []);

  const nationalityOptions = useMemo<ProfileSearchOption[]>(() => NATIONALITY_OPTIONS.map((option) => ({
    value: option.value,
    label: option.label,
    meta: countryName(option.countryCode),
  })), []);

  const selectedCityValue = hometownCity && hometownCountry ? `${hometownCity}::${hometownCountry}` : hometownCity;

  const selectCity = (option: ProfileSearchOption): void => {
    const separator = option.value.lastIndexOf('::');
    if (separator > 0) {
      setHometownCity(option.value.slice(0, separator));
      setHometownCountry(option.value.slice(separator + 2));
    } else {
      setHometownCity(option.value);
    }
    setPickerKind(null);
  };

  const selectCountry = (option: ProfileSearchOption): void => {
    const previous = hometownCountry;
    setHometownCountry(option.value);
    if (previous && previous !== option.value) {
      const knownCity = CITY_OPTIONS.find((candidate) => candidate.city.toLocaleLowerCase() === hometownCity.trim().toLocaleLowerCase());
      if (knownCity && knownCity.countryCode !== option.value) setHometownCity('');
    }
    setPickerKind(null);
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader
        title={translate("Edit profile")}
        bordered
        onBack={() => navigation.goBack()}
        right={
          <TouchableOpacity onPress={() => { void save(); }} disabled={loading} hitSlop={8} accessibilityRole="button" accessibilityLabel={translate("Save profile")}>
            {loading ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={styles.saveLink}>{translate("Save")}</Text>}
          </TouchableOpacity>
        }
      />

      <ScrollView ref={scrollRef} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.section}>{translate("PROFILE")}</Text>
        <FormField label={translate("Display name")} value={displayName} onChangeText={(t) => { setDisplayName(t); clear('displayName'); }} placeholder={translate("Your name")} maxLength={50} returnKeyType="next" onSubmitEditing={() => bioRef.current?.focus()} error={errors.displayName} testID="profile-edit-display-name" />
        <FormField ref={bioRef} label={translate("Bio")} value={bio} onChangeText={setBio} placeholder={translate("A short intro")} multiline maxLength={160} style={styles.bioInput} testID="profile-edit-bio" />
        <Text style={styles.charCount}>{bio.length}/160</Text>

        <Text style={styles.section}>{translate("INTERESTS")}</Text>
        <Text style={styles.hint}>{translate("What you enjoy. Shared interests power suggestions and matching signals.")}</Text>
        <MultiSelectOptions options={INTEREST_OPTIONS} selected={interests} onToggle={(value) => toggle(setInterests, value)} />

        <Text style={styles.section}>{translate("PURPOSE")}</Text>
        <Text style={styles.hint}>{translate("Your core reasons for using NEXUS. Stored in the existing goals field for compatibility.")}</Text>
        <MultiSelectOptions options={PURPOSE_OPTIONS} selected={goals} onToggle={(value) => toggle(setGoals, value)} />

        <Text style={styles.section}>{translate("ORIGIN")}</Text>
        <Text style={styles.hint}>{translate("Your exact birth date stays private. City, country and nationality can be shown independently.")}</Text>

        <TouchableOpacity style={styles.compactCard} onPress={() => setDatePickerOpen(true)} testID="profile-edit-dob" accessibilityRole="button">
          <View style={styles.compactMain}>
            <Text style={styles.compactLabel}>{translate("Date of birth")}</Text>
            <Text style={[styles.compactValue, !dateOfBirth && styles.pickerFieldPlaceholder]}>{dateOfBirth ? formatProfileDate(dateOfBirth) : translate("Select date")}</Text>
            <Text style={styles.compactHint}>{translate("Private exact date · 18+ required")}</Text>
          </View>
          <Icon name="calendar-outline" size={22} color={colors.primary} />
        </TouchableOpacity>
        {errors.dateOfBirth ? <Text style={styles.fieldError}>{errors.dateOfBirth}</Text> : null}
        <VisibilityLine label={translate("Age on profile")} value={showAge} onChange={setShowAge} />

        <View style={styles.originPair}>
          <PickerField label={translate("City")} value={hometownCity} placeholder={translate("Choose city")} onPress={() => setPickerKind('city')} testID="profile-edit-city" />
          <PickerField label={translate("Country")} value={countryName(hometownCountry)} placeholder={translate("Choose country")} onPress={() => setPickerKind('country')} testID="profile-edit-country" />
        </View>
        <VisibilityLine label={translate("Where I’m from")} value={showHometown} onChange={setShowHometown} />

        <PickerField label={translate("Nationality")} value={nationality} placeholder={translate("Choose nationality")} onPress={() => setPickerKind('nationality')} testID="profile-edit-nationality" />
        <VisibilityLine label={translate("Nationality")} value={showNationality} onChange={setShowNationality} />

        <Text style={styles.section}>{translate("ABOUT YOU")}</Text>
        <Text style={styles.hint}>{translate("Optional profile details. Visibility stays next to the information it controls.")}</Text>
        <FormField label={translate("Occupation")} value={occupation} onChangeText={setOccupation} placeholder={translate("e.g. Software engineer")} maxLength={80} testID="profile-edit-occupation" />
        <VisibilityLine label={translate("Occupation")} value={showOccupation} onChange={setShowOccupation} />

        <Text style={styles.fieldLabel}>{translate("Gender")}</Text>
        <ChipRow options={GENDERS} labels={GENDER_LABELS} value={gender} onChange={setGender} />
        {gender === 'self_describe' ? <FormField label={translate("Describe gender")} value={genderSelfDescribe} onChangeText={setGenderSelfDescribe} placeholder={translate("Your terms")} maxLength={40} testID="profile-edit-gender-self" /> : null}
        <VisibilityLine label={translate("Gender")} value={showGender} onChange={setShowGender} />

        <Text style={styles.fieldLabel}>{translate("Sexual orientation")}</Text>
        <ChipRow options={SEXUAL_ORIENTATIONS} labels={ORIENTATION_LABELS} value={sexualOrientation} onChange={setSexualOrientation} />
        {sexualOrientation === 'self_describe' ? <FormField label={translate("Describe orientation")} value={orientationSelfDescribe} onChangeText={setOrientationSelfDescribe} placeholder={translate("Your terms")} maxLength={40} testID="profile-edit-orientation-self" /> : null}
        <VisibilityLine label={translate("Orientation")} value={showOrientation} onChange={setShowOrientation} sensitive />

        {DATING_ENABLED ? <View onLayout={(e) => { datingYRef.current = e.nativeEvent.layout.y; }}>
          <Text style={styles.section}>{translate("DATING")}</Text>
          <Text style={styles.hint}>{translate("Opt in to appear when others use the Dating map filter. Seeking is private.")}</Text>
          <View style={styles.toggleRow}><View style={styles.toggleText}><Text style={styles.toggleLabel}>{translate("Open to dating")}</Text></View>{themedSwitch(openToDating, setOpenToDating)}</View>
          {openToDating ? <>
            <Text style={styles.fieldLabel}>{translate("Interested in")}</Text>
            <View style={styles.chipRow}>{GENDERS.filter((g) => g !== 'self_describe').map((g) => {
              const on = seekingGenders.includes(g);
              return <TouchableOpacity key={g} style={[styles.chip, on && styles.chipOn]} onPress={() => setSeekingGenders((prev) => on ? prev.filter((x) => x !== g) : [...prev, g])}><Text style={[styles.chipText, on && styles.chipTextOn]}>{GENDER_LABELS[g]}</Text></TouchableOpacity>;
            })}</View>
            <Text style={styles.hint}>{translate("Leave empty to match any gender.")}</Text>
          </> : null}
        </View> : null}

        <Text style={styles.section}>{translate("PHONE")}</Text>
        <Text style={styles.hint}>{profile?.phone ? profile.badges?.phone ? translate("Verified — changing it requires re-verification.") : translate("Saved but not verified yet.") : translate("Add and verify a phone number to strengthen trust.")}</Text>
        <View style={styles.phoneRow}>
          <Text style={[styles.phoneText, !profile?.phone && styles.phoneMuted]}>{profile?.phone ?? 'No phone on file'}</Text>
          <TouchableOpacity style={styles.phoneBtn} onPress={() => openRootScreen(navigation, 'Verification', { initialPhone: profile?.phone ?? undefined })}>
            <Text style={styles.phoneBtnText}>{profile?.phone ? (profile.badges?.phone ? translate("Change") : translate("Verify")) : translate("Add phone")}</Text>
          </TouchableOpacity>
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}
        <TouchableOpacity style={styles.btn} onPress={() => { void save(); }} disabled={loading}>{loading ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.btnText}>{translate("Save")}</Text>}</TouchableOpacity>
        <TouchableOpacity style={styles.cancelBtn} onPress={() => navigation.goBack()}><Text style={styles.cancelText}>{translate("Cancel")}</Text></TouchableOpacity>
      </ScrollView>

      <ProfileDatePicker
        visible={datePickerOpen}
        value={dateOfBirth}
        onClose={() => setDatePickerOpen(false)}
        onChange={(value) => {
          setDateOfBirth(value);
          clear('dateOfBirth');
        }}
      />
      <ProfileSearchPicker
        visible={pickerKind === 'city'}
        title={translate("City")}
        placeholder={translate("Search city or country")}
        options={cityOptions}
        selectedValue={selectedCityValue}
        allowCustom
        customLabel={(value) => `Use “${value}” as city`}
        onClose={() => setPickerKind(null)}
        onSelect={selectCity}
      />
      <ProfileSearchPicker
        visible={pickerKind === 'country'}
        title={translate("Country")}
        placeholder={translate("Search country")}
        options={countryOptions}
        selectedValue={hometownCountry}
        onClose={() => setPickerKind(null)}
        onSelect={selectCountry}
      />
      <ProfileSearchPicker
        visible={pickerKind === 'nationality'}
        title={translate("Nationality")}
        placeholder={translate("Search nationality")}
        options={nationalityOptions}
        selectedValue={nationality}
        onClose={() => setPickerKind(null)}
        onSelect={(option) => {
          setNationality(option.value);
          setPickerKind(null);
        }}
      />
    </KeyboardAvoidingView>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    saveLink: { color: colors.primary, fontSize: fontSize.md, fontWeight: '700' },
    scroll: { padding: spacing.lg, gap: spacing.sm, paddingBottom: 48 },
    section: { color: colors.primary, fontSize: fontSize.sm, fontWeight: '800', letterSpacing: 0.8, marginTop: spacing.lg, marginBottom: 4 },
    fieldLabel: { color: colors.textMuted, fontSize: fontSize.sm, fontWeight: '600', marginTop: spacing.sm, marginBottom: 6 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surfaceAlt },
    chipOn: { borderColor: colors.primary, backgroundColor: colors.primaryMutedBg },
    chipText: { color: colors.textPrimary, fontSize: fontSize.sm },
    chipTextOn: { color: colors.primary, fontWeight: '700' },
    choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    choiceChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, paddingVertical: 9, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surfaceAlt },
    choiceChipOn: { borderColor: colors.primary, backgroundColor: colors.primaryMutedBg },
    choiceIcon: { fontSize: 16 },
    choiceText: { color: colors.textPrimary, fontSize: fontSize.sm },
    choiceTextOn: { color: colors.primary, fontWeight: '700' },
    bioInput: { minHeight: 100, textAlignVertical: 'top' as const },
    charCount: { color: colors.textFaint, fontSize: fontSize.xs, textAlign: 'right' },
    hint: { color: colors.textFaint, fontSize: fontSize.xs, marginBottom: 4, lineHeight: 17 },
    compactCard: {
      minHeight: 78,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.surfaceAlt,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    compactMain: { flex: 1 },
    compactLabel: { color: colors.textMuted, fontSize: fontSize.xs, fontWeight: '600' },
    compactValue: { color: colors.textPrimary, fontSize: fontSize.md, marginTop: 3 },
    compactHint: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: 3 },
    originPair: { flexDirection: 'row', gap: 10 },
    pickerField: {
      flex: 1,
      minHeight: 68,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.surfaceAlt,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    pickerFieldTextWrap: { flex: 1, minWidth: 0 },
    pickerFieldLabel: { color: colors.textMuted, fontSize: fontSize.xs, fontWeight: '600' },
    pickerFieldValue: { color: colors.textPrimary, fontSize: fontSize.sm, marginTop: 4 },
    pickerFieldPlaceholder: { color: colors.textFaint },
    fieldError: { color: colors.danger, fontSize: fontSize.xs },
    visibilityLine: {
      minHeight: 42,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 4,
    },
    visibilityContext: { flex: 1, color: colors.textMuted, fontSize: fontSize.sm },
    visibilityState: { color: colors.textMuted, fontSize: fontSize.xs, fontWeight: '700' },
    visibilityStateOn: { color: colors.primary },
    sensitiveDefault: { color: colors.textFaint, fontSize: 10 },
    toggleRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: 14, marginTop: spacing.sm, gap: 12 },
    toggleText: { flex: 1 },
    toggleLabel: { color: colors.textPrimary, fontSize: fontSize.md, fontWeight: '600' },
    phoneRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: 14, borderWidth: 1, borderColor: colors.borderStrong, gap: 12 },
    phoneText: { flex: 1, color: colors.textPrimary, fontSize: fontSize.md },
    phoneMuted: { color: colors.textFaint },
    phoneBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.primaryMutedBg },
    phoneBtnText: { color: colors.primary, fontWeight: '700', fontSize: fontSize.sm },
    error: { color: colors.danger, fontSize: fontSize.sm, marginTop: spacing.sm },
    btn: { minHeight: 52, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: spacing.xl },
    btnText: { color: colors.onPrimary, fontWeight: '800', fontSize: fontSize.md },
    cancelBtn: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: spacing.sm },
    cancelText: { color: colors.textMuted, fontSize: fontSize.sm },
  });
}
