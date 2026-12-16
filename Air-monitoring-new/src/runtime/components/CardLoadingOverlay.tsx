import React from 'react';
import type { ComponentPropsWithoutRef, CSSProperties } from 'react';
import styles from './CardLoadingOverlay.module.css';

export type CardLoaderSize = 'sm' | 'md' | 'lg';

export type CardLoaderProps = {
  className?: string;
  color?: string;
  size?: CardLoaderSize;
};

const sizeClass: Record<CardLoaderSize, string | undefined> = {
  sm: styles.loaderSm,
  md: undefined,
  lg: styles.loaderLg,
};

export function CardLoader({ className, color, size = 'md' }: CardLoaderProps) {
  const style = color ? ({ '--loader-color': color } as CSSProperties) : undefined;
  const rootClass = [styles.loader, sizeClass[size], className].filter(Boolean).join(' ');
  return <div className={rootClass} style={style} aria-hidden />;
}

export type CardLoadingOverlayProps = CardLoaderProps & ComponentPropsWithoutRef<'div'> & {
  text?: string;
  inline?: boolean;
  textClassName?: string;
};

/** Оверлей с loader — как в sgm-sp (CardLoadingOverlay) */
export function CardLoadingOverlay({
  className,
  color,
  size = 'md',
  text,
  inline = false,
  textClassName,
  ...rest
}: CardLoadingOverlayProps) {
  const rootClass = [
    styles.root,
    inline ? styles.inline : undefined,
    className,
  ].filter(Boolean).join(' ');

  return (
    <div className={rootClass} {...rest} aria-busy="true" aria-live="polite">
      <CardLoader color={color} size={size} />
      {text ? <span className={textClassName}>{text}</span> : null}
    </div>
  );
}
