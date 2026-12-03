import { InfoPage, infoMetadata } from "../info/info-page";

export const metadata = infoMetadata("en", "overview");

export default function Page() { return <InfoPage lang="en" pageKey="overview" />; }
