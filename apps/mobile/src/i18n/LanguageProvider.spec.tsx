import React from 'react';
import { Text, TextInput } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LanguageProvider, LanguagePicker, useLanguage } from './LanguageProvider';

jest.mock('@/theme', () => ({ useAppTheme: () => ({ colors: {} }) }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(), setItem: jest.fn(),
}));

function Form(): React.JSX.Element {
  const { t } = useLanguage();
  const [name, setName] = React.useState('');
  return <>
    <LanguagePicker />
    <Text>{t('Settings')}</Text>
    <TextInput testID="name" value={name} onChangeText={setName} />
  </>;
}

const mount = () => render(<LanguageProvider><Form /></LanguageProvider>);

beforeEach(() => {
  jest.mocked(AsyncStorage.getItem).mockReset().mockResolvedValue(null);
  jest.mocked(AsyncStorage.setItem).mockReset().mockResolvedValue(undefined);
});

it('preserves input, saves the choice, restores it on restart and switches back', async () => {
  const first = mount();
  fireEvent.changeText(first.getByTestId('name'), 'Иван');
  fireEvent.press(first.getByLabelText('Български'));
  expect(first.getByText('Настройки')).toBeTruthy();
  expect(first.getByTestId('name').props.value).toBe('Иван');
  await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith('@nexus/language', 'bg'));
  first.unmount();
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce('bg');
  const second = mount();
  expect(await second.findByText('Настройки')).toBeTruthy();
  fireEvent.press(second.getByLabelText('English'));
  expect(second.getByText('Settings')).toBeTruthy();
  await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenLastCalledWith('@nexus/language', 'en'));
});

it('ignores a late preference read and lets the user retry a failed write', async () => {
  let resolveRead: (value: string) => void = () => undefined;
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(new Promise<string>((resolve) => {
    resolveRead = resolve;
  }));
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('storage'));
  const screen = mount();
  fireEvent.press(screen.getByLabelText('Български'));
  await act(async () => { resolveRead('en'); });
  expect(await screen.findByText('Проблем с настройката за език. Избери отново.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Български'));
  await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Проблем с настройката за език. Избери отново.')).toBeNull();
  expect(screen.getByText('Настройки')).toBeTruthy();
});
