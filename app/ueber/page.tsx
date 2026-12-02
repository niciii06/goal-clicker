import { InfoPage, infoMetadata } from "../info/info-page";

export const metadata = infoMetadata("de", "about");

export default function Page() { return <InfoPage lang="de" pageKey="about" />; }
