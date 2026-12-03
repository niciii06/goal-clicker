import { AL, AR, AT, AU, AZ, BA, BE, BF, BG, BR, CA, CD, CH, CI, CL, CM, CN, CO, CR, CZ, DE, DK, DZ, EC, EG, ES, FI, FR, GB_ENG, GB_NIR, GB_SCT, GB_WLS, GE, GH, GM, GN, GR, GT, HR, HT, HU, IE, IL, IS, IT, JM, JP, KN, KR, MA, ME, ML, MW, MX, NG, NL, NO, NZ, PA, PH, PL, PT, PY, RO, RS, RU, SE, SI, SK, SN, SR, TR, UA, US, UY, VE, XK, ZA, ZM } from "country-flag-icons/react/3x2";

// The walkout flags are only shown once a pack reveals a walkout card, so game-app loads this module on demand.
const WALKOUT_COUNTRY_FLAGS: Record<string, typeof FR> = {
  AL, AR, AT, AU, AZ, BA, BE, BF, BG, BR, CA, CD, CH, CI, CL, CM, CN, CO, CR, CZ, DE, DK, DZ, EC, EG,
  EN: GB_ENG, ES, FI, FR, GE, GH, GM, GN, GR, GT, HR, HT, HU, IE, IL, IS, IT, JM, JP, KN, KR, MA, ME, ML,
  MW, MX, NG, NI: GB_NIR, NL, NO, NZ, PA, PH, PL, PT, PY, RO, RS, RU, SC: GB_SCT, SE, SI, SK, SN, SR, TR,
  UA, US, UY, VE, WA: GB_WLS, XK, ZA, ZM,
};

export default function WalkoutFlagSvg({ code, className, label }: { code: string; className: string; label: string }) {
  const Flag = WALKOUT_COUNTRY_FLAGS[code] ?? CH;
  return <Flag className={className} role="img" aria-label={label} />;
}
