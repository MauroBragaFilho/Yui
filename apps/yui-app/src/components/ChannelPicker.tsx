import React from 'react';
import { SearchablePicker } from './SearchablePicker.tsx';

/** Canal de texto do servidor para escolher um (com busca; ver SearchablePicker). */
export function ChannelPicker({ channels, value, onPick, allowNone = false, testID, titulo = 'Canal' }: {
  channels: { id: string; name: string }[]; value: string | null; onPick: (id: string | null) => void; allowNone?: boolean; testID?: string; titulo?: string;
}) {
  return (
    <SearchablePicker
      testID={testID}
      titulo={titulo}
      options={channels.map((c) => ({ id: c.id, label: `#${c.name}` }))}
      value={value}
      onPick={onPick}
      noneLabel={allowNone ? 'Nenhum' : undefined}
      vazio="A Yui não vê nenhum canal de texto neste servidor."
    />
  );
}
