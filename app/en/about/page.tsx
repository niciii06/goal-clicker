import { InfoPage, infoMetadata } from "../../info/info-page";

export const metadata = infoMetadata("en", "about");

export default function Page() { return <InfoPage lang="en" pageKey="about" />; }
