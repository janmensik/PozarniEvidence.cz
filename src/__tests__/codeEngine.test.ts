import { describe, expect, it } from 'vitest';
import {
  CODE_CHAR_AUTOCORRECT_MAP,
  EQUIPMENT_CODE_ALPHABET,
  EXCLUDED_CODE_CHARS,
  autoCorrectCodeChars,
  autoCorrectEquipmentId,
  autoCorrectPlacePrefix,
  buildEquipmentCheckUrl,
  computeEquipmentCheckChar,
  diagnoseEquipmentId,
  extractEquipmentIdFromUrl,
  findExcludedCodeChars,
  formatCodeReplacements,
  generateEquipmentId,
  isStructuredEquipmentId,
  isValidEquipmentId,
  isValidPlacePrefix,
  parseScannedEquipmentId,
  sanitizePlacePrefix,
  suggestPlacePrefix,
} from '../utils.ts';

describe('Structured 6-character equipment code engine (27-char GF(27))', () => {
  it('uses a 27-char safe alphabet (0-9 + 17 letters) excluding 9 lookalike letters with canonical auto-correction', () => {
    expect(EQUIPMENT_CODE_ALPHABET).toBe('0123456789ACDEFHJKMNPRTVWXY');
    expect(EQUIPMENT_CODE_ALPHABET).toHaveLength(27);
    expect(new Set(EQUIPMENT_CODE_ALPHABET.split('')).size).toBe(27);

    // All 10 digits are allowed
    for (const d of '0123456789') {
      expect(EQUIPMENT_CODE_ALPHABET).toContain(d);
    }

    // All 9 lookalike letters are excluded and mapped to valid safe chars
    expect(EXCLUDED_CODE_CHARS).toHaveLength(9);
    for (const ch of EXCLUDED_CODE_CHARS) {
      expect(EQUIPMENT_CODE_ALPHABET).not.toContain(ch);
      const target = CODE_CHAR_AUTOCORRECT_MAP[ch];
      expect(target).toBeDefined();
      expect(EQUIPMENT_CODE_ALPHABET).toContain(target);
    }
  });

  it('derives human-intuitive unique Place prefixes strictly from the 27-char safe alphabet', () => {
    expect(suggestPlacePrefix('CAS 30R')).toBe('CA');
    expect(suggestPlacePrefix('DA (Dopravní automobil)')).toBe('DA');
    expect(suggestPlacePrefix('Člun')).toBe('CN');
    expect(suggestPlacePrefix('Jednotka · Garáž')).toBe('AR');
    expect(suggestPlacePrefix('Jednotka · Sklad')).toBe('KA');
    expect(suggestPlacePrefix('Stanice · Garáž')).toBe('AR');
    expect(suggestPlacePrefix('Technický přívěs')).toBe('TP');

    // Avoids collisions with already-used prefixes
    const second = suggestPlacePrefix('CAS 20', ['CA']);
    expect(second).not.toBe('CA');
    expect(isValidPlacePrefix(second)).toBe(true);
  });

  it('auto-corrects all 9 lookalike letters (O/Q->0, I/L->1, Z->2, S->5, G->6, B->8, U->V)', () => {
    const allLookalikes = autoCorrectCodeChars('oqilzsgbu');
    expect(allLookalikes.value).toBe('00112568V');
    expect(formatCodeReplacements(allLookalikes.replacements)).toBe(
      'O → 0, Q → 0, I → 1, L → 1, Z → 2, S → 5, G → 6, B → 8, U → V'
    );

    const idFix = autoCorrectEquipmentId('cag7o1');
    expect(idFix.original).toBe('CAG7O1');
    expect(idFix.id).toBe('CA6701');
    expect(idFix.wasCorrected).toBe(true);
    expect(idFix.replacements).toEqual([
      { from: 'G', to: '6' },
      { from: 'O', to: '0' },
    ]);

    const prefixFix = autoCorrectPlacePrefix('ga');
    expect(prefixFix.prefix).toBe('6A');
    expect(prefixFix.replacements).toEqual([{ from: 'G', to: '6' }]);
    expect(sanitizePlacePrefix('člun')).toBe('C1');
    expect(findExcludedCodeChars('S081ILU5OB2ZGQ')).toEqual([
      'S',
      'I',
      'L',
      'U',
      'O',
      'B',
      'Z',
      'G',
      'Q',
    ]);
  });

  it('generates valid structured codes matching Place prefix and avoiding collisions', () => {
    const generated: string[] = [];
    for (let i = 0; i < 60; i++) {
      const code = generateEquipmentId(generated, 'CN');
      expect(code).toHaveLength(6);
      expect(code.startsWith('CN')).toBe(true);
      expect(isStructuredEquipmentId(code)).toBe(true);
      expect(generated).not.toContain(code);
      generated.push(code);
    }
  });

  it('detects 100% of single-character typos via GF(27) finite-field check char', () => {
    const valid = generateEquipmentId([], 'CN');
    for (let pos = 0; pos < 6; pos++) {
      for (const alt of EQUIPMENT_CODE_ALPHABET) {
        if (alt === valid[pos]) continue;
        const mutated = valid.slice(0, pos) + alt + valid.slice(pos + 1);
        const diag = diagnoseEquipmentId(mutated);
        expect(diag.validStructured).toBe(false);
        expect(diag.checkCharMismatch).toBe(true);
      }
    }
  });

  it('detects 100% of two-character transpositions at any distance (GF(27) finite field)', () => {
    const samples = ['CN7M4', 'CA018', 'KA923', 'DA4X9', 'TP357', '01285'];
    for (const base5 of samples) {
      const valid = `${base5}${computeEquipmentCheckChar(base5)}`;
      expect(isStructuredEquipmentId(valid)).toBe(true);

      for (let i = 0; i < 6; i++) {
        for (let j = i + 1; j < 6; j++) {
          if (valid[i] === valid[j]) continue;
          const chars = valid.split('');
          [chars[i], chars[j]] = [chars[j], chars[i]];
          const swapped = chars.join('');
          expect(isStructuredEquipmentId(swapped)).toBe(false);
        }
      }
    }
  });

  it('preserves legacy compatibility for older 6-char alphanumeric codes', () => {
    const diag = diagnoseEquipmentId('IDP001');
    expect(diag.validLegacyFormat).toBe(true);
    expect(diag.validStructured).toBe(false);
    expect(diag.excludedChars).toEqual(['I']);
    expect(isValidEquipmentId('IDP001')).toBe(true);
  });

  it('builds canonical /item/:id QR links and extracts IDs from URLs and raw codes', () => {
    expect(buildEquipmentCheckUrl('ca7m4r', 'https://fireguard.example.com/')).toBe(
      'https://fireguard.example.com/item/CA7M4R'
    );
    expect(extractEquipmentIdFromUrl('/item/ca7m4r', '')).toBe('CA7M4R');
    expect(extractEquipmentIdFromUrl('/item/CA7M4R/', '')).toBe('CA7M4R');
    expect(extractEquipmentIdFromUrl('/', '?id=da9k3t')).toBe('DA9K3T');
    expect(extractEquipmentIdFromUrl('/', '')).toBeNull();

    expect(parseScannedEquipmentId('CA7M4R')).toBe('CA7M4R');
    expect(parseScannedEquipmentId('FIREGUARD:CA7M4R')).toBe('CA7M4R');
    expect(parseScannedEquipmentId('https://fireguard.example.com/item/ca7m4r')).toBe('CA7M4R');
    expect(parseScannedEquipmentId('https://fireguard.example.com/?id=ca7m4r')).toBe('CA7M4R');
    expect(parseScannedEquipmentId('https://fireguard.example.com/app?foo=1&id=DA9K3T')).toBe(
      'DA9K3T'
    );
  });
});
