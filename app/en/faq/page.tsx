import { InfoPage, infoMetadata } from "../../info/info-page";

export const metadata = infoMetadata("en", "faq");

export default function Page() { return <InfoPage lang="en" pageKey="faq" />; }
