import React from 'react';

export const APP_LOGO_SRC =
  '/assets/aistudio/stockpro-logo-toyota-blended.png';

interface ToyotaBrandMarkProps {
  size?: 'sm' | 'lg';
}

export function ToyotaBrandMark({ size = 'sm' }: ToyotaBrandMarkProps) {
  const isLarge = size === 'lg';

  return (
    <img
      src={APP_LOGO_SRC}
      alt="StockPro Consommables — Toyota du Maroc Agadir"
      referrerPolicy="no-referrer"
      className={`block object-contain select-none shrink-0 drop-shadow-[0_4px_12px_rgba(4,18,52,0.38)] ${
        isLarge ? 'w-44 sm:w-52 h-auto' : 'w-40 h-auto'
      }`}
      draggable={false}
    />
  );
}
