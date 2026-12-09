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
      className={`block object-contain select-none shrink-0 drop-shadow-[0_2px_8px_rgba(0,0,0,0.22)] ${
        isLarge ? 'w-44 sm:w-52 h-auto' : 'w-40 h-auto'
      }`}
      draggable={false}
    />
  );
}
