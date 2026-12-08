export type AudioScene = 'home' | 'game' | 'paused' | 'replay' | 'victory';

export type AudioCue =
  | 'number_pick' | 'place' | 'note' | 'erase'
  | 'invalid' | 'blocked' | 'conflict' | 'unit_complete'
  | 'undo' | 'redo'
  | 'hint' | 'answer_assistance'
  | 'checkpoint' | 'stack_complete'
  | 'rewind' | 'replay_pulse'
  | 'climax_genius' | 'climax_kintsugi' | 'climax_chain';

export type BgmTheme = 'bowls' | 'piano' | 'rain';

export interface AudioSettings {
  masterMuted: boolean;
  masterVolume?: number;
  sfxEnabled: boolean;
  sfxVolume: number;
  bgmEnabled: boolean;
  bgmVolume: number;
  bgmTheme?: BgmTheme;
  hapticsEnabled?: boolean;
}
