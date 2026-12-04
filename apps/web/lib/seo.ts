import type { Metadata } from "next";

const defaultSiteUrl = "https://www.taraspace.space";
const envUrl = process.env.NEXT_PUBLIC_SITE_URL;
const siteUrl = envUrl && !envUrl.includes("localhost") ? envUrl.replace(/\/$/, "") : defaultSiteUrl;

export const siteConfig = {
  name: "Tara",
  alternateName: "TaraSpace",
  title: "TaraSpace — Research infrastructure platform",
  description:
    "TaraSpace is a research infrastructure platform: a research agent plus Pentool, Kest, Argus, Taraference and LSI, built by solo founder Aungkomyint.",
  url: siteUrl,
};

export const defaultSocialImage = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: "TaraSpace study and workspace assistant",
};

export function createPageMetadata({ title, description, path, absoluteTitle = false }: { title: string; description: string; path: string; absoluteTitle?: boolean }): Metadata {
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
      siteName: siteConfig.name,
      type: "website",
      locale: "en_US",
      images: [defaultSocialImage],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [defaultSocialImage.url],
    },
  };
}

export function serializeJsonLd(value: unknown) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

const organizationId = `${siteConfig.url}/#organization`;
const websiteId = `${siteConfig.url}/#website`;
const organizationAddress = process.env.ORGANIZATION_STREET_ADDRESS && process.env.ORGANIZATION_ADDRESS_LOCALITY && process.env.ORGANIZATION_ADDRESS_COUNTRY
  ? {
      "@type": "PostalAddress",
      streetAddress: process.env.ORGANIZATION_STREET_ADDRESS,
      addressLocality: process.env.ORGANIZATION_ADDRESS_LOCALITY,
      addressRegion: process.env.ORGANIZATION_ADDRESS_REGION,
      postalCode: process.env.ORGANIZATION_POSTAL_CODE,
      addressCountry: process.env.ORGANIZATION_ADDRESS_COUNTRY,
    }
  : undefined;

export const siteJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": organizationId,
      name: siteConfig.name,
      alternateName: siteConfig.alternateName,
      url: siteConfig.url,
      logo: `${siteConfig.url}/icon.png`,
      description: siteConfig.description,
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer support",
        email: "contact@taraspace.space",
        availableLanguage: "English",
      },
      ...(organizationAddress ? { address: organizationAddress } : {}),
    },
    {
      "@type": "WebSite",
      "@id": websiteId,
      name: siteConfig.name,
      alternateName: siteConfig.alternateName,
      url: siteConfig.url,
      description: siteConfig.description,
      inLanguage: "en",
      publisher: { "@id": organizationId },
    },
    {
      "@type": "SoftwareApplication",
      name: siteConfig.name,
      alternateName: siteConfig.alternateName,
      url: siteConfig.url,
      description: siteConfig.description,
      applicationCategory: "EducationalApplication",
      operatingSystem: "Web",
      featureList: [
        "AI-assisted study and research conversations",
        "Saved conversation history",
      ],
      publisher: { "@id": organizationId },
    },
  ],
};
