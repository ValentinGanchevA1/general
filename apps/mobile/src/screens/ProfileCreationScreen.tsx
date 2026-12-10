import React, { useEffect, useRef, useState } from 'react';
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
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { NexaDiscoveryHero } from '@/components/Brand/NexaDiscoveryHero';
import { BirthDateField, CityAutocompleteField } from '@/components/Profile/ProfileOriginFields';
import { FormField } from '@/components/FormField';
import { INTEREST_OPTIONS } from '@/features/profile/interestOptions';
import { MAX_INTERESTS, toggleInterest } from '@/features/profile/interestSelection';
import { PURPOSE_OPTIONS } from '@/features/profile/goalOptions';
import { fetchProfile, updateProfile } from '@/features/profile/profileSlice';
import { registrationBirthDateError } from '@/features/auth/registrationAge';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { getOnboardingContinueLabel, TOTAL_STEPS } from '@/features/profile/onboardingNavigation';
import { fontSize, radius, spacing, useAppTheme } from '@/theme';

interface OnboardingState {
  displayName: string;
  interests: string[];
  interestCap: boolean;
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

function StepHeader({ eyebrow, title, subtitle }: StepHeaderProps): React.JSX.Element {
  const { colors } = useAppTheme();
  return (
    <View style={styles.stepHeader}>
      <Text style={[styles.stepEyebrow, { color: colors.discovery }]}>{eyebrow}</Text>
      <Text style={[styles.stepHeading, { color: colors.textPrimary }]}>{title}</Text>
      <Text style={[styles.stepSub, { color: colors.textTertiary }]}>{subtitle}</Text>
    </View>
  );
}

function StepName({ value, onChange }: { value: string; onChange: (value: string) => void }): React.JSX.Element {
  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow="IDENTITY"
        title="How should people know you?"
        subtitle="This name appears with your profile across NEXUS."
      />
      <FormField
        value={value}
        onChangeText={onChange}
        placeholder="Your name"
        autoCapitalize="words"
        autoFocus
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
            accessibilityLabel={option.label}
          >
            <Text style={styles.choiceIcon}>{option.icon}</Text>
            <Text
              numberOfLines={1}
              style={[
                styles.choiceLabel,
                { color: active ? activeBorder : colors.textSecondary },
              ]}
            >
              {option.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function StepInterests({
  selected,
  onToggle,
  atCap,
}: Readonly<{
  selected: string[];
  onToggle: (value: string) => void;
  atCap: boolean;
}>): React.JSX.Element {
  const { colors } = useAppTheme();
  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow="INTERESTS"
        title="Choose your interests"
        subtitle="Optional. Used to show relevant people and events near you. You can change these later."
      />
      <SelectableGrid options={INTEREST_OPTIONS} selected={selected} onToggle={onToggle} tone="interest" />
      <Text
        style={[styles.selectionCount, { color: atCap ? colors.warning : colors.textTertiary }]}
        accessibilityLiveRegion="polite"
      >
        {atCap
          ? `You can choose up to ${MAX_INTERESTS}.`
          : `Selected (${selected.length}/${MAX_INTERESTS})`}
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
  const { colors } = useAppTheme();
  const cityRef = useRef<TextInput>(null);

  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow="ABOUT YOU"
        title="Age & origin"
        subtitle="You must be 18+. Exact date of birth stays private; NEXUS can derive your age and zodiac from it."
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
          <Text style={[styles.toggleLabel, { color: colors.textPrimary }]}>Show age</Text>
          <Text style={[styles.toggleHint, { color: colors.textTertiary }]}>Others see age, never your exact birth date</Text>
        </View>
        <Switch
          value={showAge}
          onValueChange={(value) => onChange({ showAge: value })}
          trackColor={{ false: colors.borderStrong, true: colors.actionBorder }}
          thumbColor={showAge ? colors.actionPrimary : colors.textTertiary}
        />
      </View>
      <View style={[styles.toggleRow, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderDefault }]}>
        <View style={styles.toggleCopy}>
          <Text style={[styles.toggleLabel, { color: colors.textPrimary }]}>Show where I’m from</Text>
          <Text style={[styles.toggleHint, { color: colors.textTertiary }]}>City and country on your public profile</Text>
        </View>
        <Switch
          value={showHometown}
          onValueChange={(value) => onChange({ showHometown: value })}
          trackColor={{ false: colors.borderStrong, true: colors.actionBorder }}
          thumbColor={showHometown ? colors.actionPrimary : colors.textTertiary}
        />
      </View>
    </View>
  );
}

function StepPurpose({ selected, onToggle }: { selected: string[]; onToggle: (value: string) => void }): React.JSX.Element {
  const { colors } = useAppTheme();
  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow="PURPOSE"
        title="Why are you here?"
        subtitle="Choose your core reasons for using NEXUS. Purpose helps shape discovery without replacing your interests."
      />
      <SelectableGrid options={PURPOSE_OPTIONS} selected={selected} onToggle={onToggle} tone="purpose" />
      <Text style={[styles.selectionCount, { color: colors.textTertiary }]}>
        Choose at least one. You can change your Purpose later.
      </Text>
    </View>
  );
}

function StepVisibility({ value, onChange }: { value: 'public' | 'private'; onChange: (value: 'public' | 'private') => void }): React.JSX.Element {
  const { colors } = useAppTheme();
  const optionStyle = (selected: boolean) => ({
    backgroundColor: selected ? colors.discoverySoft : colors.surfaceSecondary,
    borderColor: selected ? colors.discovery : colors.borderDefault,
  });

  return (
    <View style={styles.stepBody}>
      <StepHeader
        eyebrow="MAP VISIBILITY"
        title="Choose how you appear on the map."
        subtitle="Visibility can be changed any time in Settings."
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
          <Text style={[styles.visibilityTitle, { color: value === 'public' ? colors.discovery : colors.textPrimary }]}>Discoverable</Text>
          <Text style={[styles.visibilitySub, { color: colors.textTertiary }]}>Nearby people can find your profile on the map</Text>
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
          <Text style={[styles.visibilityTitle, { color: value === 'private' ? colors.actionPrimary : colors.textPrimary }]}>Private browsing</Text>
          <Text style={[styles.visibilitySub, { color: colors.textTertiary }]}>Explore the map without being shown to others</Text>
        </View>
        {value === 'private' ? <Icon name="check-circle" size={21} color={colors.actionPrimary} /> : null}
      </TouchableOpacity>
    </View>
  );
}

function OnboardingFooter({
  step,
  interestCount,
  allowAdvance,
  loading,
  onBack,
  onAdvance,
}: Readonly<{
  step: number;
  interestCount: number;
  allowAdvance: boolean;
  loading: boolean;
  onBack: () => void;
  onAdvance: () => void;
}>): React.JSX.Element {
  const { colors } = useAppTheme();
  const continueLabel = getOnboardingContinueLabel(step, interestCount);
  return (
    <View style={[styles.footer, { backgroundColor: colors.canvas, borderTopColor: colors.borderSubtle }]}>
      <TouchableOpacity style={[styles.backButton, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderSubtle }]} onPress={onBack} activeOpacity={0.8}>
        <Icon name="arrow-left" size={24} color={colors.textSecondary} />
        <Text style={[styles.backText, { color: colors.textSecondary }]}>Back</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.continueButton, { backgroundColor: colors.actionPrimary, opacity: allowAdvance && !loading ? 1 : 0.45 }]}
        onPress={onAdvance}
        disabled={!allowAdvance || loading}
        activeOpacity={0.82}
      >
        {loading ? <ActivityIndicator color={colors.onPrimary} /> : <>
          <Text style={[styles.continueText, { color: colors.onPrimary }]}>
            {continueLabel}
          </Text>
          <Icon name="arrow-right" size={24} color={colors.onPrimary} />
        </>}
      </TouchableOpacity>
    </View>
  );
}

export function ProfileCreationScreen(): React.JSX.Element {
  const { colors } = useAppTheme();
  const dispatch = useAppDispatch();
  const authUser = useAppSelector((state) => state.auth.user);
  const { loading, error, profile } = useAppSelector((state) => state.profile);
  const existingBirthDate = profile && authUser && profile.id === authUser.id
    ? profile.dateOfBirth
    : null;

  const [step, setStep] = useState(0);
  const [form, setForm] = useState<OnboardingState>({
    displayName: authUser?.displayName ?? '',
    interests: [],
    interestCap: false,
    dateOfBirth: '',
    hometownCity: '',
    hometownCountry: '',
    showAge: true,
    showHometown: true,
    goals: [],
    visibility: 'public',
  });
  const birthDateForForm = form.dateOfBirth || existingBirthDate || '';
  const [originError, setOriginError] = useState('');

  // Reuse the DOB that the server accepted during registration, instead of
  // asking for it again in onboarding. This profile is owner-only data.
  useEffect(() => {
    if (authUser?.id) void dispatch(fetchProfile());
  }, [authUser?.id, dispatch]);

  const toggleGoal = (value: string): void => {
    setForm((current) => ({
      ...current,
      goals: current.goals.includes(value)
        ? current.goals.filter((item) => item !== value)
        : [...current.goals, value],
    }));
  };

  const toggleInterestValue = (value: string): void => {
    setForm((current) => {
      const result = toggleInterest(current.interests, value);
      return { ...current, interests: result.next, interestCap: result.atCap };
    });
  };

  const canAdvance = (): boolean => {
    if (step === 1) return form.displayName.trim().length > 0;
    if (step === 2) return true;
    if (step === 3) {
      const dob = birthDateForForm.trim();
      return registrationBirthDateError(dob) === null;
    }
    if (step === 4) return form.goals.length > 0;
    return true;
  };

  const advance = (): void => {
    if (step === 3) {
      const dob = birthDateForForm.trim();
      const dateError = registrationBirthDateError(dob);
      if (dateError) {
        setOriginError(dateError);
        return;
      }
      setOriginError('');
    }

    if (step < TOTAL_STEPS) {
      setStep((current) => current + 1);
      return;
    }

    void dispatch(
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
    );
  };

  if (step === 0) {
    return (
      <View style={[styles.root, { backgroundColor: colors.canvas }]}>
        <ScrollView contentContainerStyle={styles.welcomeBody} showsVerticalScrollIndicator={false}>
          <NexaDiscoveryHero />
          <Text style={[styles.welcomeHeading, { color: colors.textPrimary }]}>Make the map yours.</Text>
          <Text style={[styles.welcomeSub, { color: colors.textSecondary }]}>Tell NEXUS what you like, why you’re here, and how you want to appear nearby.</Text>
        </ScrollView>
        <View style={[styles.welcomeFooter, { backgroundColor: colors.canvas, borderTopColor: colors.borderSubtle }]}> 
          <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.actionPrimary }]} onPress={() => setStep(1)} activeOpacity={0.82} accessibilityRole="button">
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>Set up my profile</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const allowAdvance = canAdvance();

  return (
    <KeyboardAvoidingView style={[styles.root, { backgroundColor: colors.canvas }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.progressWrap} accessible accessibilityLabel={`Profile setup step ${step} of ${TOTAL_STEPS}`}>
        <View style={styles.progressHeader}>
          <Text style={[styles.progressLabel, { color: colors.textTertiary }]}>PROFILE SETUP</Text>
          <Text style={[styles.progressCount, { color: colors.discovery }]}>{step}/{TOTAL_STEPS}</Text>
        </View>
        <View style={styles.progressRow}>
          {Array.from({ length: TOTAL_STEPS }).map((_, index) => (
            <View key={index} style={[styles.progressSegment, { backgroundColor: index < step ? colors.discovery : colors.borderSubtle }]} />
          ))}
        </View>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {step === 1 ? <StepName value={form.displayName} onChange={(displayName) => setForm((current) => ({ ...current, displayName }))} /> : null}
        {step === 2 ? <StepInterests selected={form.interests} atCap={form.interestCap} onToggle={toggleInterestValue} /> : null}
        {step === 3 ? <StepOrigin dateOfBirth={birthDateForForm} hometownCity={form.hometownCity} hometownCountry={form.hometownCountry} showAge={form.showAge} showHometown={form.showHometown} error={originError} onChange={(patch) => setForm((current) => ({ ...current, ...patch }))} /> : null}
        {step === 4 ? <StepPurpose selected={form.goals} onToggle={toggleGoal} /> : null}
        {step === 5 ? <StepVisibility value={form.visibility} onChange={(visibility) => setForm((current) => ({ ...current, visibility }))} /> : null}
        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}
      </ScrollView>

      <OnboardingFooter
        step={step}
        interestCount={form.interests.length}
        allowAdvance={allowAdvance}
        loading={loading}
        onBack={() => setStep((current) => Math.max(0, current - 1))}
        onAdvance={advance}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  welcomeBody: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.xl, paddingTop: 40, paddingBottom: 24 },
  welcomeHeading: { marginTop: spacing.lg, fontSize: 32, fontWeight: '800', letterSpacing: -0.7 },
  welcomeSub: { marginTop: spacing.sm, fontSize: fontSize.md, lineHeight: 23 },
  welcomeFooter: { padding: spacing.xl, borderTopWidth: StyleSheet.hairlineWidth },
  primaryButton: { minHeight: 56, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { fontSize: fontSize.md, fontWeight: '800' },
  progressWrap: { paddingHorizontal: spacing.xl, paddingTop: 52, paddingBottom: spacing.lg },
  progressHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  progressLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 1.6 },
  progressCount: { fontSize: 14, fontWeight: '800' },
  progressRow: { flexDirection: 'row', gap: 8 },
  progressSegment: { height: 4, flex: 1, borderRadius: 4 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: spacing.xl, paddingBottom: 32 },
  stepBody: { paddingTop: spacing.xl },
  stepHeader: { marginBottom: spacing.xl },
  stepEyebrow: { fontSize: 13, fontWeight: '800', letterSpacing: 1.4, marginBottom: 10 },
  stepHeading: { fontSize: 32, lineHeight: 38, fontWeight: '700', letterSpacing: -0.6 },
  stepSub: { marginTop: 10, fontSize: fontSize.md, lineHeight: 23 },
  choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choiceChip: { width: '48%', minHeight: 54, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  choiceIcon: { fontSize: 20 },
  choiceLabel: { flex: 1, fontSize: fontSize.md, fontWeight: '600' },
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
  backButton: { minHeight: 56, width: 112, borderWidth: 1, borderRadius: radius.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  backText: { fontSize: fontSize.md, fontWeight: '700' },
  continueButton: { minHeight: 56, flex: 1, borderRadius: radius.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  continueText: { fontSize: fontSize.md, fontWeight: '800' },
});