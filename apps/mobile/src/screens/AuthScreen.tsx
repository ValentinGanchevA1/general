import { useLanguage, LanguagePicker } from '@/i18n/LanguageProvider';
import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MANY_WORLDS_WALKTHROUGH_ENABLED } from '@/features/onboarding/walkthrough';
import { OrbitHeader } from '@/components/Brand/OrbitalHorizon';
import { GoogleMark } from '@/components/GoogleMark';
import { PasswordRecoveryScreen } from './PasswordRecoveryScreen';
import { clearPasswordRecovery } from '@/features/auth/passwordResetSlice';
import { FormField } from '@/components/FormField';
import { BirthDateField } from '@/components/Profile/ProfileOriginFields';
import { registrationBirthDateError } from '@/features/auth/registrationAge';
import { PRIVACY_POLICY_URL, SUPPORT_EMAIL, TERMS_OF_SERVICE_URL } from '@/constants/app';
import { clearError, login, loginWithGoogle, register } from '@/features/auth/authSlice';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { setPendingPhoneVerify } from '@/services/pendingPhone';
import { fontSize, radius, spacing, useAppTheme } from '@/theme';

// Linear character classes only — avoids super-linear backtracking on adversarial input.
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const MIN_PASSWORD_LEN = 8;

const MODE_LABELS = {
  login: { primary: 'Sign in', autoComplete: 'current-password' },
  register: { primary: 'Join NEXUS', autoComplete: 'new-password' },
} as const;

interface FieldErrors {
  email?: string;
  password?: string;
  confirmPassword?: string;
  displayName?: string;
  dateOfBirth?: string;
}

function validate(
  mode: 'login' | 'register',
  email: string,
  password: string,
  displayName: string,
  dateOfBirth: string,
): FieldErrors {
  const errors: FieldErrors = {};
  const e = email.trim();
  if (!e) {
    errors.email = 'Email is required';
  } else if (!EMAIL_RE.test(e)) {
    errors.email = 'Enter a valid email address';
  }
  if (!password) {
    errors.password = 'Password is required';
  } else if (password.length < MIN_PASSWORD_LEN) {
    errors.password = `Password must be at least ${MIN_PASSWORD_LEN} characters`;
  }
  if (mode === 'register') {
    const name = displayName.trim();
    if (!name) {
      errors.displayName = 'Display name is required';
    } else if (name.length < 2) {
      errors.displayName = 'Display name must be at least 2 characters';
    }
    const dateError = registrationBirthDateError(dateOfBirth);
    if (dateError) errors.dateOfBirth = dateError;
  }
  return errors;
}

export function AuthScreen(): React.JSX.Element {
  const { t, language } = useLanguage();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const dispatch = useAppDispatch();
  const { loading, error } = useAppSelector((s) => s.auth);

  const [recovering, setRecovering] = useState(false);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [phone, setPhone] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  const phoneRef = useRef<TextInput>(null);

  const clearFieldError = useCallback((key: keyof FieldErrors) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const submit = (): void => {
    void (async () => {
      if (loading) return;
      dispatch(clearError());
      const nextErrors = validate(mode, email, password, displayName, dateOfBirth);
      if (MANY_WORLDS_WALKTHROUGH_ENABLED && mode === 'register' && confirmPassword !== password) {
        nextErrors.confirmPassword = 'Passwords must match';
      }
      setFieldErrors(nextErrors);
      if (Object.keys(nextErrors).length > 0) return;

      if (mode === 'login') {
        void dispatch(login({ email: email.trim(), password }));
        return;
      }

      const action = await dispatch(
        register({
          email: email.trim(),
          password,
          displayName: displayName.trim(),
          dateOfBirth,
        }),
      );
      if (register.fulfilled.match(action) && phone.trim().length >= 8) {
        await setPendingPhoneVerify(phone.trim());
      }
    })();
  };

  const toggleMode = (): void => {
    dispatch(clearError());
    setFieldErrors({});
    setPasswordVisible(false);
    setConfirmPassword('');
    setDateOfBirth(''); // Never retain a previous registration DOB when switching modes.
    setMode((m) => (m === 'login' ? 'register' : 'login'));
  };

  const openLink = (url: string): void => {
    void Linking.openURL(url).catch(() => {
      Alert.alert(t('Unable to open link'), language === 'bg' ? `За помощ пиши на ${SUPPORT_EMAIL}.` : `Please contact ${SUPPORT_EMAIL} for help.`);
    });
  };

  const requestPasswordHelp = (): void => {
    dispatch(clearPasswordRecovery());
    dispatch(clearError());
    setPassword('');
    setPasswordVisible(false);
    setRecovering(true);
  };

  const isLogin = mode === 'login';
  const labels = MODE_LABELS[mode];

  if (recovering) {
    return <PasswordRecoveryScreen initialEmail={email} onClose={(recoveryEmail) => {
      setEmail(recoveryEmail);
      setPassword('');
      setFieldErrors({});
      setRecovering(false);
    }} />;
  }

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.canvas }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: Math.max(insets.top, 24), paddingBottom: Math.max(insets.bottom, 24) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <LanguagePicker />
        <OrbitHeader registration={!isLogin} />
        <View style={styles.content}>
          <Text accessibilityRole="header" style={[styles.title, !isLogin && styles.tightSpacing, { color: colors.textPrimary }]}>
            {isLogin ? t('Welcome to NEXUS') : t('Create your NEXUS account')}
          </Text>
          <View style={[styles.tabs, !isLogin && styles.tightSpacing, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderDefault }]}>
            {(['login', 'register'] as const).map((value) => {
              const active = mode === value;
              const title = value === 'login' ? t('Sign in') : t('Create account');
              return (
                <TouchableOpacity
                  key={value}
                  accessibilityRole="tab"
                  accessibilityLabel={language === 'bg' ? 'Формуляр за ' + title.toLowerCase() : title + ' form'}
                  accessibilityState={{ selected: active, disabled: loading }}
                  disabled={loading}
                  onPress={() => { if (!active) toggleMode(); }}
                  style={[styles.tab, active && { backgroundColor: colors.actionSoft, borderColor: colors.actionPrimary }]}
                >
                  <Text style={[styles.tabText, { color: active ? colors.textPrimary : colors.textSecondary }]}>{title}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {!isLogin ? (
            <Text style={[styles.step, { color: colors.textSecondary }]}>{t('1 / 3  ·  Account')}</Text>
          ) : null}
          <View style={[styles.form, !isLogin && styles.registrationForm]}>
            {mode === 'register' ? (
              <FormField
                placeholder={t('Display name')}
                value={displayName}
                onChangeText={(text) => {
                  setDisplayName(text);
                  clearFieldError('displayName');
                }}
                autoCapitalize="words"
                returnKeyType="next"
                onSubmitEditing={() => emailRef.current?.focus()}
                error={fieldErrors.displayName ? t(fieldErrors.displayName) : undefined}
                accessibilityLabel={t('Display name')}
              />
            ) : null}

            <FormField
              ref={emailRef}
              leadingAccessory={<Icon name="email-outline" size={22} color={colors.textSecondary} style={styles.fieldIcon} />}
              placeholder={t('Email')}
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                clearFieldError('email');
              }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              returnKeyType="next"
              onSubmitEditing={() =>
                mode === 'register' ? phoneRef.current?.focus() : passwordRef.current?.focus()
              }
              error={fieldErrors.email ? t(fieldErrors.email) : undefined}
              accessibilityLabel={t('Email')}
            />

            {mode === 'register' ? (
              <FormField
                ref={phoneRef}
                placeholder={t('Phone (optional) e.g. +359888123456')}
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                autoComplete="tel"
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                accessibilityLabel={t('Phone number optional')}
              />
            ) : null}

            {mode === 'register' ? (
              <View style={styles.birthDateSection}>
                <BirthDateField
                  value={dateOfBirth}
                  onChange={(value) => {
                    setDateOfBirth(value);
                    clearFieldError('dateOfBirth');
                  }}
                  onComplete={() => passwordRef.current?.focus()}
                  error={fieldErrors.dateOfBirth ? t(fieldErrors.dateOfBirth) : undefined}
                />
                <Text style={[styles.birthDateHint, { color: colors.textSecondary }]}>
                  {t('NEXUS Social is for adults aged 18+. Your date of birth stays private.')}
                </Text>
              </View>
            ) : null}

            <FormField
              ref={passwordRef}
              placeholder={t('Password')}
              value={password}
              onChangeText={(text) => {
                setPassword(text);
                clearFieldError('password');
              }}
              leadingAccessory={<Icon name="lock-outline" size={22} color={colors.textSecondary} style={styles.fieldIcon} />}
              trailingAccessory={
                <TouchableOpacity
                  onPress={() => setPasswordVisible((visible) => !visible)}
                  style={styles.visibilityButton}
                  accessibilityRole="button"
                  accessibilityLabel={passwordVisible ? t('Hide password') : t('Show password')}
                  accessibilityState={{ selected: passwordVisible }}
                >
                  <Icon name={passwordVisible ? 'eye-off-outline' : 'eye-outline'} size={24} color={colors.textSecondary} />
                </TouchableOpacity>
              }
              secureTextEntry={!passwordVisible}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={labels.autoComplete}
              returnKeyType="done"
              onSubmitEditing={submit}
              error={fieldErrors.password ? t(fieldErrors.password) : undefined}
              accessibilityLabel={t('Password')}
            />

            {MANY_WORLDS_WALKTHROUGH_ENABLED && !isLogin ? (
              <FormField placeholder={t('Confirm password')} value={confirmPassword}
                onChangeText={(text) => { setConfirmPassword(text); clearFieldError('confirmPassword'); }}
                secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="new-password"
                accessibilityLabel={t('Confirm password')} error={fieldErrors.confirmPassword ? t(fieldErrors.confirmPassword) : undefined} onSubmitEditing={submit} />
            ) : null}
            {error ? <Text style={[styles.error, { color: colors.danger }]}>{t(error)}</Text> : null}

            <TouchableOpacity
              style={[styles.primaryButton, loading && styles.disabled]}
              onPress={submit}
              disabled={loading}
              activeOpacity={0.82}
              accessibilityRole="button"
              accessibilityState={{ disabled: loading, busy: loading }}
              accessibilityLabel={t(labels.primary)}
            >
              <LinearGradient
                colors={['#5944C6', '#7543C8']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.primaryFill}
              >
                {loading ? (
                  <ActivityIndicator color={colors.onPrimary} />
                ) : (
                  <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
                    {t(labels.primary)}
                  </Text>
                )}
              </LinearGradient>
            </TouchableOpacity>

            {isLogin ? (
              <TouchableOpacity
                onPress={requestPasswordHelp}
                style={styles.textButton}
                accessibilityRole="button"
                accessibilityLabel={t('Forgot password?')}
              >
                <Text style={[styles.linkText, { color: colors.textSecondary }]}>{t('Forgot password?')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <View style={styles.dividerRow}>
            <View style={[styles.dividerLine, { backgroundColor: colors.borderDefault }]} />
            <Text style={[styles.dividerText, { color: colors.textSecondary }]}>{t('or')}</Text>
            <View style={[styles.dividerLine, { backgroundColor: colors.borderDefault }]} />
          </View>

          <TouchableOpacity
            style={[
              styles.googleButton,
              loading && styles.disabled,
              {
                backgroundColor: colors.surfaceSecondary,
                borderColor: colors.borderStrong,
              },
            ]}
            onPress={() => {
              dispatch(clearError());
              setFieldErrors({});
              void dispatch(loginWithGoogle());
            }}
            disabled={loading}
            activeOpacity={0.82}
            accessibilityRole="button"
            accessibilityState={{ disabled: loading }}
            accessibilityLabel={t('Continue with Google')}
          >
            <GoogleMark />
            <Text style={[styles.googleButtonText, { color: colors.textPrimary }]}>
              {t('Continue with Google')}
            </Text>
          </TouchableOpacity>

          <View style={styles.legalRow}>
            <TouchableOpacity accessibilityRole="link" onPress={() => openLink(TERMS_OF_SERVICE_URL)} style={styles.legalButton}>
              <Text style={[styles.legalLink, { color: colors.textSecondary }]}>{t('Terms of Service')}</Text>
            </TouchableOpacity>
            <Text accessible={false} style={{ color: colors.textSecondary }}>·</Text>
            <TouchableOpacity accessibilityRole="link" onPress={() => openLink(PRIVACY_POLICY_URL)} style={styles.legalButton}>
              <Text style={[styles.legalLink, { color: colors.textSecondary }]}>{t('Privacy Policy')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 0 },
  content: { width: '100%', maxWidth: 460, paddingHorizontal: spacing.xl, alignSelf: 'center' },
  tabs: { flexDirection: 'row', borderWidth: 1, borderRadius: 28, padding: 3, marginBottom: 18 },
  tab: { flex: 1, borderWidth: 1, borderColor: 'transparent', borderRadius: 24, minHeight: 46, justifyContent: 'center', paddingHorizontal: 6 },
  tabText: { fontWeight: '600', textAlign: 'center', fontSize: 15 },
  tightSpacing: { marginBottom: 10 },
  registrationForm: { gap: 8 },
  step: { marginBottom: 8, fontWeight: '600', letterSpacing: 1 },
  form: { gap: spacing.md },
  title: { fontSize: 25, letterSpacing: -0.5, fontWeight: '600', textAlign: 'center', marginBottom: 18 },
  fieldIcon: { marginLeft: spacing.lg },
  birthDateSection: { gap: spacing.xs },
  birthDateHint: { fontSize: fontSize.xs, lineHeight: 18 },
  visibilityButton: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  error: { fontSize: fontSize.sm, lineHeight: 19, textAlign: 'center' },
  primaryButton: { borderRadius: radius.pill, overflow: 'hidden', marginTop: spacing.sm },
  primaryFill: { minHeight: 52, alignItems: 'center', justifyContent: 'center', padding: spacing.md },
  primaryButtonText: { fontSize: fontSize.lg, fontWeight: '500' },
  disabled: { opacity: 0.55 },
  textButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  linkText: { fontSize: fontSize.md, textDecorationLine: 'underline' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.md, marginBottom: spacing.md, gap: spacing.lg },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
  dividerText: { fontSize: fontSize.sm },
  googleButton: { minHeight: 52, borderRadius: radius.pill, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.md },
  googleButtonText: { fontWeight: '500', fontSize: fontSize.md, flexShrink: 1 },
  legalRow: { marginTop: 12, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: spacing.sm },
  legalButton: { minHeight: 44, justifyContent: 'center' },
  legalLink: { fontSize: fontSize.xs, textDecorationLine: 'underline' },
});
