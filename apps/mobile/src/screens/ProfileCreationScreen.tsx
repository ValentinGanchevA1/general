import { useLanguage } from '@/i18n/useLanguage';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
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
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OrbitHeader } from '@/components/Brand/OrbitalHorizon';
import { BirthDateField, CityAutocompleteField } from '@/components/Profile/ProfileOriginFields';
import { FormField } from '@/components/FormField';
import { INTEREST_OPTIONS, interestLabel } from '@/features/profile/interestOptions';
import { PURPOSE_OPTIONS } from '@/features/profile/goalOptions';
import { updateProfile } from '@/features/profile/profileSlice';
import { registrationBirthDateError } from '@/features/auth/registrationAge';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { fontSize, radius, spacing, useAppTheme } from '@/theme';

import { labelTitle, LABEL_OPTIONS, canAdvanceWalkthroughStep, writeIdentityLabels, type IdentityLabel } from '@/features/onboarding/walkthrough';
import { WORLD_MODES, WORLD_MODE_IDS, type WorldModeId } from '@/features/worldModes/worldModes';
import { activateWorldMode, completeFirstRunWorldSelection, finishFirstRunWorldSelection } from '@/features/worldModes/worldModesSlice';
import { pickAndUploadPhoto } from '@/features/profile/photos';
import { logout } from '@/features/auth/authSlice';

type SetupProps = Readonly<{ condensed?: boolean }>;
const MIN_INTERESTS = 3;

interface OnboardingState {
  displayName: string;
  interests: string[];
  dateOfBirth: string;
  hometownCity: string;
  hometownCountry: string;
  showAge: boolean;
  showHometown: boolean;
  /** Persisted as `goals`; surfaced to users as Purpose. */
  goals: string[];
  visibility: 'public' | 'private';
}

interface StepHeaderProps {
  eyebrow: string;
  title: string;
  subtitle: string;
}

function SetupProgress({ current, total, label }: Readonly<{ current: number; total: number; label: string }>): React.JSX.Element {
  const { colors } = useAppTheme();
  return (
    <View style={styles.progressWrap} accessible accessibilityRole="progressbar"
      accessibilityLabel={label + ' step ' + current + ' of ' + total}
      accessibilityValue={{ min: 1, max: total, now: current }}>
      <View style={styles.progressHeader}>
        <Text style={[styles.progressLabel, { color: colors.textSecondary }]}>{label.toUpperCase()}</Text>
        <Text style={[styles.progressCount, { color: colors.textPrimary }]}>{current} / {total}</Text>
      </View>
      <View style={styles.progressRow}>
        {Array.from({ length: total }, (_, index) => (
          <View key={index} style={[styles.progressSegment, {
            backgroundColor: index < current ? colors.actionPrimary : colors.borderDefault,
          }]} />
        ))}
      </View>
    </View>
  );
}

function StepHeader({ eyebrow, title, subtitle }: StepHeaderProps): React.JSX.Element {
  const { colors } = useAppTheme();
  return (
    <View style={styles.stepHeader}>
      <Text style={[styles.stepEyebrow, { color: colors.discovery }]}>{eyebrow}</Text>
      <Text accessibilityRole="header" style={[styles.stepHeading, { color: colors.textPrimary }]}>{title}</Text>
      <Text style={[styles.stepSub, { color: colors.textSecondary }]}>{subtitle}</Text>
    </View>
  );
}

function StepName({ value, onChange }: { value: string; onChange: (value: string) => void }): React.JSX.Element {
  const { t: translate } = useLanguage();
  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow={translate("IDENTITY")}
        title={translate("How should people know you?")}
        subtitle={translate("This name appears with your profile across NEXUS.")}
      />
      <FormField
        value={value}
        onChangeText={onChange}
        placeholder={translate("Your name")}
        autoCapitalize="words"
        maxLength={40}
        testID="onboarding-display-name"
      />
    </View>
  );
}

function SelectableGrid({
  options,
  selected,
  onToggle,
  tone,
}: {
  options: ReadonlyArray<{ value: string; label: string; icon: string }>;
  selected: string[];
  onToggle: (value: string) => void;
  tone: 'interest' | 'purpose';
}): React.JSX.Element {
  const { colors } = useAppTheme();
  const { t: translate } = useLanguage();
  const activeBackground = tone === 'interest' ? colors.discoverySoft : colors.actionSoft;
  const activeBorder = tone === 'interest' ? colors.discovery : colors.actionPrimary;

  return (
    <View style={styles.choiceGrid}>
      {options.map((option) => {
        const active = selected.includes(option.value);
        return (
          <TouchableOpacity
            key={option.value}
            style={[
              styles.choiceChip,
              {
                backgroundColor: active ? activeBackground : colors.surfaceSecondary,
                borderColor: active ? activeBorder : colors.borderDefault,
              },
            ]}
            onPress={() => onToggle(option.value)}
            activeOpacity={0.72}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={translate(option.label)}
          >
            <Icon name={active ? 'check-circle' : 'circle-outline'} size={19}
              color={active ? activeBorder : colors.textSecondary} />
            <Text
              style={[
                styles.choiceLabel,
                { color: active ? activeBorder : colors.textSecondary },
              ]}
            >
              {translate(option.label)}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function StepInterests({ selected, onToggle }: { selected: string[]; onToggle: (value: string) => void }): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow={translate("INTERESTS")}
        title={translate("What are you into?")}
        subtitle={translate("Choose at least three interests to help you find people and activities nearby.")}
      />
      <SelectableGrid options={INTEREST_OPTIONS} selected={selected} onToggle={onToggle} tone="interest" />
      <Text style={[styles.selectionCount, { color: colors.textSecondary }]}>
        {selected.length} {translate("selected · minimum")} {MIN_INTERESTS}
      </Text>
    </View>
  );
}

function StepOrigin({
  dateOfBirth,
  hometownCity,
  hometownCountry,
  showAge,
  showHometown,
  onChange,
  error,
}: {
  dateOfBirth: string;
  hometownCity: string;
  hometownCountry: string;
  showAge: boolean;
  showHometown: boolean;
  onChange: (patch: Partial<OnboardingState>) => void;
  error: string;
}): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const cityRef = useRef<TextInput>(null);

  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow={translate("ABOUT YOU")}
        title={translate("Age & origin")}
        subtitle={translate("You must be 18+. Exact date of birth stays private; NEXUS can derive your age and zodiac from it.")}
      />
      <View style={styles.originFields}>
        <BirthDateField
          value={dateOfBirth}
          onChange={(value) => onChange({ dateOfBirth: value })}
          onComplete={() => cityRef.current?.focus()}
          error={error || undefined}
        />
        <CityAutocompleteField
          ref={cityRef}
          city={hometownCity}
          country={hometownCountry}
          onCityChange={(value) => onChange({ hometownCity: value })}
          onCountryChange={(value) => onChange({ hometownCountry: value })}
        />
      </View>
      <View style={[styles.toggleRow, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderDefault }]}>
        <View style={styles.toggleCopy}>
          <Text style={[styles.toggleLabel, { color: colors.textPrimary }]}>{translate("Show age")}</Text>
          <Text style={[styles.toggleHint, { color: colors.textSecondary }]}>{translate("Others see age, never your exact birth date")}</Text>
        </View>
        <Switch
          value={showAge}
          onValueChange={(value) => onChange({ showAge: value })}
          trackColor={{ false: colors.borderStrong, true: colors.actionBorder }}
          thumbColor={showAge ? colors.actionPrimary : colors.textSecondary}
        />
      </View>
      <View style={[styles.toggleRow, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderDefault }]}>
        <View style={styles.toggleCopy}>
          <Text style={[styles.toggleLabel, { color: colors.textPrimary }]}>{translate("Show where I’m from")}</Text>
          <Text style={[styles.toggleHint, { color: colors.textSecondary }]}>{translate("City and country on your public profile")}</Text>
        </View>
        <Switch
          value={showHometown}
          onValueChange={(value) => onChange({ showHometown: value })}
          trackColor={{ false: colors.borderStrong, true: colors.actionBorder }}
          thumbColor={showHometown ? colors.actionPrimary : colors.textSecondary}
        />
      </View>
    </View>
  );
}

function StepPurpose({ selected, onToggle }: { selected: string[]; onToggle: (value: string) => void }): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow={translate("PURPOSE")}
        title={translate("Why are you here?")}
        subtitle={translate("Choose at least one goal. You can change it later.")}
      />
      <SelectableGrid options={PURPOSE_OPTIONS} selected={selected} onToggle={onToggle} tone="purpose" />
      <Text style={[styles.selectionCount, { color: colors.textSecondary }]}>
        {selected.length} {translate("selected")} </Text>
    </View>
  );
}

function StepVisibility({ value, onChange }: { value: 'public' | 'private'; onChange: (value: 'public' | 'private') => void }): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const optionStyle = (selected: boolean) => ({
    backgroundColor: selected ? colors.discoverySoft : colors.surfaceSecondary,
    borderColor: selected ? colors.discovery : colors.borderDefault,
  });

  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow={translate("MAP VISIBILITY")}
        title={translate("Choose how you appear on the map.")}
        subtitle={translate("Visibility can be changed any time in Settings.")}
      />
      <TouchableOpacity
        style={[styles.visibilityCard, optionStyle(value === 'public')]}
        onPress={() => onChange('public')}
        activeOpacity={0.78}
        accessibilityRole="button"
        accessibilityState={{ selected: value === 'public' }}
      >
        <View style={[styles.visibilityIcon, { backgroundColor: colors.discoveryMutedBg }]}>
          <Icon name="map-marker-radius-outline" size={24} color={colors.discovery} />
        </View>
        <View style={styles.visibilityText}>
          <Text style={[styles.visibilityTitle, { color: value === 'public' ? colors.discovery : colors.textPrimary }]}>{translate("Discoverable")}</Text>
          <Text style={[styles.visibilitySub, { color: colors.textSecondary }]}>{translate("Nearby people can find your profile on the map")}</Text>
        </View>
        {value === 'public' ? <Icon name="check-circle" size={21} color={colors.discovery} /> : null}
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.visibilityCard, optionStyle(value === 'private')]}
        onPress={() => onChange('private')}
        activeOpacity={0.78}
        accessibilityRole="button"
        accessibilityState={{ selected: value === 'private' }}
      >
        <View style={[styles.visibilityIcon, { backgroundColor: colors.actionSoft }]}>
          <Icon name="eye-off-outline" size={24} color={colors.actionPrimary} />
        </View>
        <View style={styles.visibilityText}>
          <Text style={[styles.visibilityTitle, { color: value === 'private' ? colors.actionPrimary : colors.textPrimary }]}>{translate("Private browsing")}</Text>
          <Text style={[styles.visibilitySub, { color: colors.textSecondary }]}>{translate("Explore the map without being shown to others")}</Text>
        </View>
        {value === 'private' ? <Icon name="check-circle" size={21} color={colors.actionPrimary} /> : null}
      </TouchableOpacity>
    </View>
  );
}

export function ProfileCreationScreen({ condensed = false }: SetupProps = {}): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const dispatch = useAppDispatch();
  const authUser = useAppSelector((state) => state.auth.user);
  const { loading: fetching, saving, error, profile } = useAppSelector((state) => state.profile);
  const loading = fetching || saving;
  const submitting = useRef(false);
  const existingBirthDate = profile && authUser && profile.id === authUser.id
    ? profile.dateOfBirth
    : null;

  const [step, setStep] = useState<2 | 3>(condensed ? 3 : 2);
  const [form, setForm] = useState<OnboardingState>({
    displayName: authUser?.displayName ?? '',
    interests: [],
    dateOfBirth: '',
    hometownCity: '',
    hometownCountry: '',
    showAge: false,
    showHometown: false,
    goals: [],
    visibility: 'private',
  });
  const birthDateForForm = form.dateOfBirth || existingBirthDate || '';

  const toggleArrayValue = (key: 'interests' | 'goals', value: string): void => {
    setForm((current) => ({
      ...current,
      [key]: current[key].includes(value)
        ? current[key].filter((item) => item !== value)
        : [...current[key], value],
    }));
  };

  const originError = registrationBirthDateError(birthDateForForm.trim());
  const scroll = useRef<ScrollView>(null);
  const offsets = useRef({ name: 0, birth: 0, interests: 0, goals: 0 });
  function nextRequirement() {
    if (!form.displayName.trim()) return { section: 'name', text: 'Enter a display name' } as const;
    if (originError) return { section: 'birth', text: originError } as const;
    if (step === 2) return null;
    const remaining = MIN_INTERESTS - form.interests.length;
    if (remaining > 0) {
      const text = form.interests.length === 0 ? 'Choose at least three interests'
        : remaining === 1 ? 'Choose one more interest' : 'Choose ' + remaining + ' more interests';
      return { section: 'interests', text } as const;
    }
    if (!form.goals.length) return { section: 'goals', text: 'Choose at least one goal' } as const;
    return null;
  }

  const missing = nextRequirement();
  const allowAdvance = !missing;
  const advance = (): void => {
    if (!allowAdvance || loading || submitting.current) return;
    if (step === 2) {
      setStep(3);
      return;
    }

    submitting.current = true;
    void Promise.resolve(dispatch(
      updateProfile({
        displayName: form.displayName.trim(),
        // Legacy completion currently relies on bio being non-null. Bio authoring moves to Profile v3.
        bio: '',
        interests: form.interests,
        dateOfBirth: birthDateForForm.trim(),
        hometownCity: form.hometownCity.trim() || null,
        hometownCountry: form.hometownCountry.trim() || null,
        showAge: form.showAge,
        showHometown: form.showHometown,
        goals: form.goals,
        visibility: form.visibility,
      }),
    )).finally(() => { submitting.current = false; });
  };

  const isLastStep = step === 3;
  const canGoBack = isLastStep && !condensed;

  return (
    <KeyboardAvoidingView style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top, paddingBottom: insets.bottom }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SetupProgress current={step} total={3} label={translate("Profile setup")} />
      <ScrollView ref={scroll} pointerEvents={saving ? 'none' : 'auto'} key={step} style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.horizon}><OrbitHeader compact /></View>
        {step === 2 || condensed ? <>
          <View onLayout={({ nativeEvent }) => { offsets.current.name = nativeEvent.layout.y; }}>
            <StepName value={form.displayName} onChange={(displayName) => setForm((current) => ({ ...current, displayName }))} />
          </View>
          <View onLayout={({ nativeEvent }) => { offsets.current.birth = nativeEvent.layout.y; }}>
            <StepOrigin dateOfBirth={birthDateForForm} hometownCity={form.hometownCity} hometownCountry={form.hometownCountry} showAge={form.showAge} showHometown={form.showHometown} error={birthDateForForm ? originError ?? '' : ''} onChange={(patch) => setForm((current) => ({ ...current, ...patch }))} />
          </View>
          <StepVisibility value={form.visibility} onChange={(visibility) => setForm((current) => ({ ...current, visibility }))} />
        </> : null}
        {step === 3 ? <>
          <View onLayout={({ nativeEvent }) => { offsets.current.interests = nativeEvent.layout.y; }}>
            <StepInterests selected={form.interests} onToggle={(value) => toggleArrayValue('interests', value)} />
          </View>
          <View onLayout={({ nativeEvent }) => { offsets.current.goals = nativeEvent.layout.y; }}>
            <StepPurpose selected={form.goals} onToggle={(value) => toggleArrayValue('goals', value)} />
          </View>
        </> : null}
      </ScrollView>

      {error ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.requirement, { color: colors.danger }]}>
          {translate(error)}
        </Text>
      ) : null}
      {missing && !loading ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={translate(missing.text)}
          accessibilityHint={translate("Scroll to this section")}
          style={styles.jump}
          onPress={() => {
            Keyboard.dismiss();
            scroll.current?.scrollTo({ y: Math.max(0, offsets.current[missing.section] - 8), animated: true });
          }}
        >
          <Text style={[styles.requirement, { color: colors.discovery }]} accessibilityLiveRegion="polite">
            {translate(missing.text)}
          </Text>
          <Icon name="chevron-right" size={18} color={colors.discovery} />
        </TouchableOpacity>
      ) : null}
      <View style={[styles.footer, { backgroundColor: colors.canvas, borderTopColor: colors.borderSubtle }]}>
        <TouchableOpacity
          accessibilityRole="button"
          disabled={loading}
          style={[styles.backButton, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderSubtle }]}
          onPress={() => canGoBack ? setStep(2) : void dispatch(logout())}
          activeOpacity={0.8}
        >
          {canGoBack ? <Icon name="arrow-left" size={20} color={colors.textSecondary} /> : null}
          <Text style={[styles.backText, { color: colors.textSecondary }]}>{canGoBack ? translate("Back") : translate("Sign out")}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button" accessibilityState={{ disabled: !allowAdvance || loading, busy: loading }}
          style={[styles.continueButton, { backgroundColor: colors.actionPrimary, opacity: allowAdvance && !loading ? 1 : 0.45 }]}
          onPress={advance}
          disabled={!allowAdvance || loading}
          activeOpacity={0.82}
        >
          {loading ? <ActivityIndicator color={colors.onPrimary} /> : <>
            <Text style={[styles.continueText, { color: colors.onPrimary }]}>{isLastStep ? translate("Enter NEXUS") : translate("Continue")}</Text>
            <Icon name="arrow-right" size={24} color={colors.onPrimary} />
          </>}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

/** The grouped walkthrough, enabled only in the dedicated Many Worlds QA build. */
export function MandatoryWorldWalkthrough({ condensed = false }: SetupProps = {}): React.JSX.Element {
  const { t: translate } = useLanguage();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const dispatch = useAppDispatch();
  const user = useAppSelector((state) => state.auth.user);
  const ownProfile = useAppSelector((state) => state.profile.profile);
  const world = useAppSelector((state) => state.worldModes);
  const profile = ownProfile?.id === user?.id ? ownProfile : null;
  const [form, setForm] = useState<OnboardingState>(() => ({
    displayName: profile?.displayName ?? user?.displayName ?? '',
    interests: profile?.interests ?? [],
    dateOfBirth: profile?.dateOfBirth ?? '',
    hometownCity: profile?.hometownCity ?? '',
    hometownCountry: profile?.hometownCountry ?? '',
    showAge: profile?.showAge ?? false,
    showHometown: profile?.showHometown ?? false,
    goals: profile?.goals ?? [],
    visibility: profile?.visibility ?? 'private',
  }));
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [avatar, setAvatar] = useState(profile?.avatarUrl ?? null);
  const [labels, setLabels] = useState<IdentityLabel[]>([]);
  const [selectedWorld, setSelectedWorld] = useState<WorldModeId | null>(null);
  const [step, setStep] = useState<2 | 3>(condensed ? 3 : 2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(true);
  const locked = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const last = step === 3;
  const dateError = registrationBirthDateError(form.dateOfBirth.trim());
  const draft = { ...form, labels, world: selectedWorld, birthDateValid: dateError === null };
  const ready = canAdvanceWalkthroughStep(last ? 'summary' : 'profile', draft);

  const toggle = (key: 'interests' | 'goals', value: string): void => setForm((current) => ({
    ...current,
    [key]: current[key].includes(value) ? current[key].filter((item) => item !== value) : [...current[key], value],
  }));

  const photo = async (): Promise<void> => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      const updated = await pickAndUploadPhoto();
      if (live.current && updated?.[0]) setAvatar(updated[0].url);
    } catch { if (live.current) setError('Could not upload the photo. Try again or continue without one.'); }
    finally { locked.current = false; if (live.current) setBusy(false); }
  };

  const advance = async (): Promise<void> => {
    if (!ready || locked.current) return;
    setError('');
    if (!last) { setStep(3); return; }
    if (!user || !selectedWorld || world.ownerId !== user.id || !world.hydrated) {
      setError('Your World preferences are still loading. Try again.');
      return;
    }
    locked.current = true; setBusy(true);
    try {
      // Only a private device preference; the server profile contract is unchanged.
      await writeIdentityLabels(user.id, labels);
      if (!live.current) return;
      if (world.firstRunPending) {
        await dispatch(completeFirstRunWorldSelection({ userId: user.id, id: selectedWorld })).unwrap();
        if (!live.current) return;
        dispatch(finishFirstRunWorldSelection());
      } else {
        await dispatch(activateWorldMode({ userId: user.id, id: selectedWorld })).unwrap();
      }
      if (!live.current) return;
      // The final confirmation alone completes the owner profile. Failed saves stay on Summary.
      await dispatch(updateProfile({
        displayName: form.displayName.trim(), bio: bio.trim(), interests: form.interests,
        goals: form.goals, dateOfBirth: form.dateOfBirth.trim(),
        hometownCity: form.hometownCity.trim() || null, hometownCountry: form.hometownCountry.trim() || null,
        showAge: form.showAge, showHometown: form.showHometown, visibility: form.visibility,
      })).unwrap();
    } catch { if (live.current) setError('Could not save your setup. Your entries are retained; try again.'); }
    finally { locked.current = false; if (live.current) setBusy(false); }
  };

  return (
    <KeyboardAvoidingView style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top, paddingBottom: insets.bottom }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SetupProgress current={step} total={3} label={translate("Personalization")} />
      <ScrollView key={step} style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.horizon}><OrbitHeader compact /></View>
        {!last || condensed ? <>
          <StepHeader eyebrow={translate("PROFILE")} title={translate("Tell us about yourself.")} subtitle={translate("One account, one identity across every NEXUS world.")} />
          <TouchableOpacity disabled={busy} onPress={() => { void photo(); }} accessibilityRole="button" accessibilityLabel={translate("Choose optional profile photo")}
            style={[styles.visibilityCard, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderDefault, justifyContent: 'center' }]}>
            {avatar ? <Image source={{ uri: avatar }} style={{ width: 72, height: 72, borderRadius: 36 }} /> : <Icon name="account-circle-outline" size={64} color={colors.discovery} />}
            <Text style={{ color: colors.textPrimary }}>{translate("Profile photo (optional)")}</Text>
          </TouchableOpacity>
          <FormField label={translate("Display name")} value={form.displayName} onChangeText={(displayName) => setForm((old) => ({ ...old, displayName }))} maxLength={40} testID="walkthrough-name" />
          <FormField label={translate("Short bio (optional)")} value={bio} onChangeText={setBio} multiline maxLength={240} testID="walkthrough-bio" />
          <StepOrigin dateOfBirth={form.dateOfBirth} hometownCity={form.hometownCity} hometownCountry={form.hometownCountry}
            showAge={form.showAge} showHometown={form.showHometown} error={dateError ?? ''} onChange={(patch) => setForm((old) => ({ ...old, ...patch }))} />
          <StepVisibility value={form.visibility} onChange={(visibility) => setForm((old) => ({ ...old, visibility }))} />
        </> : null}
        {last ? <StepInterests selected={form.interests} onToggle={(value) => toggle('interests', value)} /> : null}
        {last ? <StepPurpose selected={form.goals} onToggle={(value) => toggle('goals', value)} /> : null}
        {last ? <>
          <StepHeader eyebrow={translate("LABELS")} title={translate("How would you describe yourself?")} subtitle={translate("These are your own labels. Choose any, or leave them empty. They stay private on this QA device.")} />
          <View style={styles.choiceGrid}>
            {LABEL_OPTIONS.map((label) => {
              const active = labels.includes(label);
              return <TouchableOpacity key={label} testID={'identity-label-' + label} accessibilityRole="button" accessibilityState={{ selected: active }}
                onPress={() => setLabels((old) => active ? old.filter((item) => item !== label) : [...old, label])}
                style={[styles.choiceChip, { backgroundColor: active ? colors.actionSoft : colors.surfaceSecondary, borderColor: active ? colors.actionPrimary : colors.borderDefault }]}>
                {active ? <Icon name="check" size={18} color={colors.actionPrimary} /> : null}
                <Text style={[styles.choiceLabel, { color: colors.textPrimary }]}>{translate(labelTitle(label))}</Text>
              </TouchableOpacity>;
            })}
          </View>
        </> : null}
        {last ? <>
          <StepHeader eyebrow={translate("WORLD GATEWAY")} title={translate("Choose your starting world.")} subtitle={translate("Preview a world. Your choice changes presentation, not your privacy or permissions.")} />
          <View style={styles.choiceGrid}>
            {WORLD_MODE_IDS.map((id) => {
              const mode = WORLD_MODES[id];
              const active = selectedWorld === id;
              return <TouchableOpacity key={id} testID={'walkthrough-world-' + id} accessibilityRole="button" accessibilityState={{ selected: active }}
                onPress={() => setSelectedWorld(id)} style={[styles.choiceChip, { minHeight: 88, flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start', borderColor: active ? colors.actionPrimary : colors.borderDefault, backgroundColor: active ? colors.actionSoft : colors.surfaceSecondary }]}>
                <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>{active ? '✓ ' : ''}{translate(mode.label)}</Text>
                <Text style={{ color: colors.textSecondary, fontSize: fontSize.xs }}>{translate(mode.subtitle)}</Text>
              </TouchableOpacity>;
            })}
          </View>
          {selectedWorld ? <Text style={[styles.stepSub, { color: colors.textSecondary }]}>{translate(WORLD_MODES[selectedWorld].description)}</Text> : null}
        </> : null}
        {last && ready ? <>
          <StepHeader eyebrow={translate("SUMMARY")} title={translate("Review your choices")} subtitle={translate("Edit any selection before opening the map.")} />
          {[
            ['Profile', form.displayName],
            ['Interests', form.interests.map(interestLabel).map(translate).join(', ')],
            ['Goals', form.goals.map((goal) => PURPOSE_OPTIONS.find((option) => option.value === goal)?.label ?? goal).map(translate).join(', ')],
            ['Labels', labels.length ? labels.map(labelTitle).map(translate).join(', ') : 'None selected'],
            ['World', selectedWorld ? WORLD_MODES[selectedWorld].label : 'Not selected'],
            ['Map visibility', form.visibility === 'private' ? 'Private browsing' : 'Discoverable'],
          ].map(([title, value]) => <View key={title} style={[styles.visibilityCard, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderDefault }]}>
            <View style={styles.visibilityText}><Text style={[styles.visibilityTitle, { color: colors.textPrimary }]}>{translate(title ?? '')}</Text>
              <Text style={[styles.visibilitySub, { color: colors.textSecondary }]}>{title === 'Profile' ? value : translate(value ?? '')}</Text></View>
          </View>)}
        </> : null}
        {error ? <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>{translate(error)}</Text> : null}
      </ScrollView>
      {last && !ready ? <Text style={[styles.requirement, { color: colors.textSecondary }]} accessibilityLiveRegion="polite">
        {!canAdvanceWalkthroughStep('profile', draft) ? translate("Check your name and birth date") :
          form.interests.length < 3 ? translate("Choose at least three interests") : !form.goals.length ? translate("Choose a goal") : translate("Choose a world")}
      </Text> : null}
      <View style={[styles.footer, { backgroundColor: colors.canvas, borderTopColor: colors.borderSubtle }]}>
        <TouchableOpacity disabled={busy} onPress={() => condensed || !last ? void dispatch(logout()) : setStep(2)}
          style={[styles.backButton, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderSubtle }]} accessibilityRole="button">
          <Text style={[styles.backText, { color: colors.textSecondary }]}>{condensed || !last ? translate("Sign out") : translate("Back")}</Text>
        </TouchableOpacity>
        <TouchableOpacity disabled={!ready || busy} onPress={() => { void advance(); }} testID="walkthrough-continue"
          style={[styles.continueButton, { backgroundColor: colors.actionPrimary, opacity: ready && !busy ? 1 : 0.45 }]} accessibilityRole="button" accessibilityState={{ disabled: !ready || busy, busy }}>
          {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={[styles.continueText, { color: colors.onPrimary }]}>{last ? translate("Enter NEXUS") : translate("Continue")}</Text>}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  jump: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  requirement: { flexShrink: 1, textAlign: 'center', padding: 6, fontSize: 13 },
  horizon: { marginHorizontal: -spacing.xl, marginBottom: 8 },
  progressWrap: { paddingHorizontal: spacing.xl, paddingVertical: 14 },
  progressHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  progressLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 1.6 },
  progressCount: { fontSize: 14, fontWeight: '800' },
  progressRow: { flexDirection: 'row', gap: 8 },
  progressSegment: { height: 4, flex: 1, borderRadius: 4 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: spacing.xl, paddingBottom: 32 },
  stepBody: { paddingTop: spacing.sm },
  stepHeader: { marginBottom: spacing.md, marginTop: spacing.xs },
  stepEyebrow: { fontSize: 13, fontWeight: '800', letterSpacing: 1.4, marginBottom: 10 },
  stepHeading: { fontSize: 25, lineHeight: 31, fontWeight: '700', letterSpacing: -0.6 },
  stepSub: { marginTop: 10, fontSize: fontSize.md, lineHeight: 23 },
  choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choiceChip: { flexBasis: '47%', flexGrow: 1, minHeight: 50, paddingVertical: 10, paddingHorizontal: 11, borderRadius: radius.lg, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  choiceLabel: { flexShrink: 1, fontSize: fontSize.sm, fontWeight: '600' },
  selectionCount: { marginTop: spacing.md, fontSize: fontSize.sm },
  originFields: { gap: spacing.sm },
  toggleRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.md, padding: 14, marginTop: spacing.sm, gap: 12 },
  toggleCopy: { flex: 1 },
  toggleLabel: { fontSize: fontSize.md, fontWeight: '600' },
  toggleHint: { marginTop: 2, fontSize: fontSize.xs },
  visibilityCard: { minHeight: 86, borderWidth: 1, borderRadius: radius.lg, padding: 16, marginBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 14 },
  visibilityIcon: { width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  visibilityText: { flex: 1 },
  visibilityTitle: { fontSize: fontSize.md, fontWeight: '800' },
  visibilitySub: { marginTop: 3, fontSize: fontSize.sm, lineHeight: 19 },
  error: { marginTop: spacing.md, fontSize: fontSize.sm },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.xl, paddingVertical: 18, flexDirection: 'row', gap: 14 },
  backButton: { minHeight: 56, minWidth: 84, borderWidth: 1, borderRadius: radius.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  backText: { fontSize: fontSize.md, fontWeight: '700' },
  continueButton: { minHeight: 56, flex: 1, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  continueText: { flexShrink: 1, textAlign: 'center', fontSize: fontSize.md, fontWeight: '800' },
});
