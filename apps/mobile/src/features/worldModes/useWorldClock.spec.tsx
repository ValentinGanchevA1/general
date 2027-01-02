import React from 'react';
import { AppState, Text } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { useWorldClock } from './useWorldClock';

function Clock({ focused }: Readonly<{ focused: boolean }>) {
  const { phase, running } = useWorldClock(focused);
  return <Text>{phase + (running ? ' active' : ' paused')}</Text>;
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('stops in background, refreshes on resume and detaches on blur', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2027, 0, 2, 8, 59));
  const remove = jest.fn();
  const subscribe = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });
  const screen = render(<Clock focused />);
  const handler = subscribe.mock.calls.find(([event]) => event === 'change')?.[1] as (state: string) => void;
  act(() => handler('active'));
  expect(screen.getByText('Dawn active')).toBeTruthy();
  act(() => { jest.advanceTimersByTime(60_000); });
  expect(screen.getByText('Day active')).toBeTruthy();
  act(() => handler('background'));
  jest.setSystemTime(new Date(2027, 0, 2, 22));
  act(() => { jest.advanceTimersByTime(60_000); });
  expect(screen.getByText('Day paused')).toBeTruthy();
  act(() => handler('active'));
  expect(screen.getByText('Night active')).toBeTruthy();
  screen.rerender(<Clock focused={false} />);
  expect(screen.getByText('Night paused')).toBeTruthy();
  expect(remove).toHaveBeenCalled();
});
