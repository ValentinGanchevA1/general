import type { WorldModeId } from './worldModes';

// Local vector illustrations in a 160 × 120 frame. The left edge fades under copy.
type Illustration = Readonly<{ icon: string; ink: string; lines: string; highlight: string }>;

export const worldArtwork: Readonly<Record<WorldModeId, Illustration>> = {
  nexus: {
    icon: 'orbit', ink: '#211D4D',
    lines: 'M40 60a60 27 -28 1 0 106 -56a60 27 -28 1 0 -106 56 M36 32a63 27 28 1 0 112 60a63 27 28 1 0 -112 -60 M54 60a40 40 0 1 0 80 0a40 40 0 1 0 -80 0',
    highlight: 'M94 42L112 60 94 78 76 60Z M129 24a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
  },
  noir: {
    icon: 'moon-waning-crescent', ink: '#142334',
    lines: 'M15 120L80 0M30 120L95 0M45 120L110 0M60 120L125 0M75 120L140 0M90 120L155 0M105 120L170 0M120 120L185 0M135 120L200 0',
    highlight: 'M123 29a35 35 0 1 0 5 64a43 43 0 0 1 -5 -64Z',
  },
  profiler: {
    icon: 'fingerprint', ink: '#342054',
    lines: 'M47 85C25 -17 168 -23 146 84 M56 95C33 -10 153 -8 136 80L126 110 M67 106C47 56 66 27 95 27C147 27 118 95 116 113 M80 110C58 66 77 35 96 38C125 42 108 88 104 104',
    highlight: 'M94 103C77 76 83 48 96 49C110 51 99 77 101 81 M94 63L93 78',
  },
  pathfinder: {
    icon: 'compass-outline', ink: '#103C40',
    lines: 'M0 82L49 37 81 71 121 18 174 84 M0 96L49 51 81 85 121 32 174 98 M0 110L49 65 81 99 121 46 174 112 M0 124L49 79 81 113 121 60 174 126',
    highlight: 'M40 108Q29 88 73 91T108 64T133 46 M130 42a4 4 0 1 0 8 0a4 4 0 1 0 -8 0',
  },
  nocturne: {
    icon: 'weather-night', ink: '#361849',
    lines: 'M0 96H39V72H53V48H66V83H79V56H93V97H106V67H117V79H130V33H141V73H152V52H160 M0 104H160 M40 112H131',
    highlight: 'M87 36L90 25 100 22 90 19 87 8 84 19 74 22 84 25Z M112 37V47M107 42H117M55 18V26M51 22H59',
  },
  diplomat: {
    icon: 'handshake-outline', ink: '#402E1A',
    lines: 'M23 60a42 42 0 1 0 84 0a42 42 0 1 0 -84 0 M73 60a42 42 0 1 0 84 0a42 42 0 1 0 -84 0 M32 60a33 33 0 1 0 66 0a33 33 0 1 0 -66 0 M82 60a33 33 0 1 0 66 0a33 33 0 1 0 -66 0',
    highlight: 'M90 26Q124 60 90 94Q56 60 90 26Z',
  },
  architect: {
    icon: 'cube-outline', ink: '#123052',
    lines: 'M0 60L90 8 180 60 90 112Z M0 90L90 38 180 90 M0 30L90 82 180 30 M38 38V98L90 128 142 98V38 M90 0V120 M12 0V120 M168 0V120',
    highlight: 'M64 45L90 30 116 45V75L90 90 64 75Z M64 45L90 60 116 45 M90 60V90',
  },
  bazaar: {
    icon: 'storefront-outline', ink: '#482329',
    lines: 'M0 20H160 M0 40Q12 64 24 40Q36 64 48 40Q60 64 72 40Q84 64 96 40Q108 64 120 40Q132 64 144 40Q156 64 168 40 M24 40L36 0 M48 40L56 0 M72 40L76 0 M96 40V0 M120 40L116 0 M144 40L136 0 M42 120V92a19 19 0 0 1 38 0V120 M128 120V92a19 19 0 0 1 38 0V120',
    highlight: 'M85 120V86a19 19 0 0 1 38 0V120 M104 68V57',
  },
  vanguard: {
    icon: 'shield-star-outline', ink: '#44192F',
    lines: 'M18 45L93 -10 168 45 M18 62L93 7 168 62 M18 79L93 24 168 79 M18 96L93 41 168 96 M18 113L93 58 168 113 M18 130L93 75 168 130',
    highlight: 'M60 99L93 75 126 99 M72 108L93 93 114 108',
  },
  sanctuary: {
    icon: 'sprout-outline', ink: '#153B32',
    lines: 'M0 93Q39 70 87 95T180 92 M0 103Q39 80 87 105T180 102 M0 113Q39 90 87 115T180 112 M96 86Q43 89 40 35Q95 37 96 86 M96 86Q161 81 150 14Q91 19 96 86',
    highlight: 'M63 56Q100 77 97 102 M96 82Q111 46 133 34',
  },
};
