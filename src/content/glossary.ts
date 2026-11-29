// Plain-language explanations of the jargon the interface shows. Used by <Term>.

export const GLOSSARY: Record<string, string> = {
  holdover: 'Holdover: the Galileo signal is lost, so the local clock keeps time on its own. Its error grows every second until the signal returns.',
  locked: 'Locked: the receiver is following Galileo and knows the time to within a few nanoseconds.',
  osnma: 'OSNMA (Open Service Navigation Message Authentication): Galileo signs its navigation messages so a receiver can reject forged (spoofed) signals.',
  spoofing: 'Spoofing: an attacker broadcasts fake satellite signals so the receiver believes a wrong time or position.',
  meaconing:
    'Meaconing: an attacker records real satellite signals and re-broadcasts them with a delay. The signatures stay valid, so OSNMA alone cannot see it.',
  p95: '95th-percentile delay: 95 % of messages arrived faster than this. It shows the worst delay most users actually experience.',
  handover: 'Handover: a terminal or gateway switches its antenna from one satellite to another as satellites move across the sky.',
  modcod: 'MODCOD: the modulation and coding the link chooses. Bad weather forces a more robust, slower MODCOD.',
  esn0: 'Es/N0: signal strength compared with noise. Higher is better; each MODCOD needs a minimum value.',
  margin: 'Link margin: how much signal is left over above the minimum needed. Below 0 dB the link stops working.',
  contract: 'Service contract: the promise a service must keep (e.g. "95 % of messages delivered within 2 s"). Passed = kept so far.',
  availability: 'Availability: share of time a route existed and the service was allowed to run.',
  ransomware: "Ransomware: malware encrypts a ground station's systems, taking it fully or partly out of service until it is recovered.",
  nis2: 'NIS2: the EU directive that requires operators of essential services (including space ground infrastructure) to manage and document cyber risk.',
  pqc: 'Post-quantum cryptography: encryption that stays secure against future quantum computers. It costs extra bytes per message.',
  rain: 'Rain fade: rain drops absorb and scatter high-frequency (Ka/Ku) radio waves, weakening the link (ITU-R P.618/P.838).',
  cloud: 'Cloud attenuation: liquid water in clouds weakens the signal slightly (ITU-R P.840, Copernicus ERA5 cloud data).',
  scintillation: 'Scintillation: fast signal flicker caused by turbulent, humid air (ITU-R P.618, Copernicus ERA5 humidity).',
};

export type GlossaryKey = keyof typeof GLOSSARY;
