// Auto selects 44.1 or 48 kHz. Lower sample rates use the MPEG-2 bitrate table.
export function mp3Bitrates(rate) {
  return rate === 16000 || rate === 24000
    ? [16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
    : [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
}
