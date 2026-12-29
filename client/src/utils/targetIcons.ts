import type { EventType } from '../../../shared/types';

/**
 * Clean white SVG silhouettes oriented pointing UP (0° = North)
 * so rotating by `heading` degrees aligns them with the exact flight vector.
 */
export function getTargetSvgMarkup(type: EventType, size = 16): string {
  switch (type) {
    case 'shahed':
      // Delta-wing Shahed silhouette
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2L14 8L21 17.5L19.5 19L13.5 15.5L13.2 21L12 22L10.8 21L10.5 15.5L4.5 19L3 17.5L10 8L12 2Z"/>
      </svg>`;
    case 'jet_drone':
      // Swept-wing jet drone silhouette
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2C12.8 2 13.4 3.5 13.5 6.5L21 14L20.5 16L13.5 12.8L13.2 18.5L16 20.5V22L12 20.8L8 22V20.5L10.8 18.5L10.5 12.8L3.5 16L3 14L10.5 6.5C10.6 3.5 11.2 2 12 2Z"/>
      </svg>`;
    case 'missile':
      // Cruise missile silhouette
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 1.5C13.1 3.2 13.5 5 13.5 7.5V10.5L20 13.5V15.3L13.5 13.8V18.5L16 20.5V22L12 20.7L8 22V20.5L10.5 18.5V13.8L4 15.3V13.5L10.5 10.5V7.5C10.5 5 10.9 3.2 12 1.5Z"/>
      </svg>`;
    case 'ballistic':
      // Ballistic vertical rocket
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 1.5C14.2 4.5 15 8 15 12V16L17.5 19.5V21.5L14 20L12 22.5L10 20L6.5 21.5V19.5L9 16V12C9 8 9.8 4.5 12 1.5Z"/>
      </svg>`;
    case 'kab':
      // Glide bomb silhouette
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 3C13.5 4.5 14 6.5 14 9V11L19 14V15.8L14 14.5V18L16 20H8L10 18V14.5L5 15.8V14L10 11V9C10 6.5 10.5 4.5 12 3Z"/>
      </svg>`;
    case 'recon_drone':
      // Straight-wing recon UAV
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 4L13.2 9.5H22V11.5H13.2L12.8 18L16 19.5V21L12 20L8 21V19.5L11.2 18L10.8 11.5H2V9.5H10.8L12 4Z"/>
      </svg>`;
    case 'explosion':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2L14.5 8.2L21 6.5L16.8 11.8L22 16L15.3 15.8L15.8 22L11.8 17L7.5 21.5L8.6 15.3L2 14.8L7.5 11.2L4.2 5.5L10.2 8.2L12 2Z"/>
      </svg>`;
    case 'air_defense':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2L4 5.5V11.5C4 16.8 7.4 21.4 12 23C16.6 21.4 20 16.8 20 11.5V5.5L12 2Z"/>
      </svg>`;
    default:
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor">
        <circle cx="12" cy="12" r="5"/>
      </svg>`;
  }
}
