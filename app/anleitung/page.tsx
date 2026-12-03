import { InfoPage, infoMetadata } from "../info/info-page";

export const metadata = infoMetadata("de", "guide");

export default function Page() { return <InfoPage lang="de" pageKey="guide" />; }
