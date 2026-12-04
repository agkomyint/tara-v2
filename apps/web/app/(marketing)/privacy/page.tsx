import type { Metadata } from "next";

import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Privacy Policy",
  description:
    "How Tara collects, uses, protects, and shares personal information and workspace content.",
  path: "/privacy",
});

const updatedAt = "October 19, 2026";

export default function PrivacyPolicyPage() {
  return (
    <MarketingPageShell>
      <article className="max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
          Last updated: {updatedAt}
        </p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Privacy Policy
        </h1>

        <div className="mt-8 space-y-8 text-base leading-7 text-muted-foreground">
          <section>
            <h2 className="text-xl font-semibold text-foreground">Overview</h2>
            <p className="mt-3">
              Tara Workspace is a study and project workspace for conversations,
              notes, questions, and plans. This Privacy Policy explains what
              information we collect, how we use it, when we share it, and the
              choices you have.
            </p>
            <p className="mt-3">
              This policy is a product policy, not legal advice. If Tara is used
              in a regulated setting or at larger scale, this policy should be
              reviewed by qualified counsel.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Information We Collect</h2>
            <p className="mt-3">We collect the information needed to operate Tara:</p>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>
                Account information provided through Google sign-in, such as
                your name, email address, role, account status, and profile image.
              </li>
              <li>
                Chat prompts and responses, plus files or images you
                choose to upload.
              </li>
              <li>
                Authentication and security data, such as session information,
                sign-in attempts, rate-limit events, and admin account actions.
              </li>
              <li>
                Support and feedback information, such as issue reports,
                screenshots or diagnostic context you submit, browser, device,
                viewport, page path, language, and timezone.
              </li>
              <li>
                Usage and analytics data, such as page views and basic product
                interaction information collected through analytics tools.
              </li>
              <li>
                Local preferences, such as theme and sidebar state, which may be
                stored in browser storage or cookies.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">How We Use Information</h2>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>Provide, secure, and maintain your Tara account.</li>
              <li>Save and show your conversations and uploaded files.</li>
              <li>Enforce plan limits and manage Free or Pro access.</li>
              <li>Respond to feedback, support requests, and bug reports.</li>
              <li>Improve product reliability, usability, and security.</li>
              <li>Prevent abuse, unauthorized access, fraud, and data loss.</li>
              <li>Comply with legal, tax, accounting, and operational obligations.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">How We Share Information</h2>
            <p className="mt-3">
              We do not sell your workspace content. We share information only
              when needed to operate Tara, including with:
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-6">
              <li>Hosting and database providers.</li>
              <li>Authentication, security, rate-limiting, and analytics providers.</li>
              <li>Issue tracking or support tools when you submit feedback.</li>
              <li>Legal authorities when required by law or to protect rights and safety.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Data Retention</h2>
            <p className="mt-3">
              We keep account and workspace information while your account is
              active or as needed to provide the service. Security, and support records may be retained longer when
              needed for fraud prevention, accounting, dispute handling, legal
              compliance, or service integrity.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Security</h2>
            <p className="mt-3">
              We use reasonable technical and organizational safeguards,
              including authenticated sessions, authorization checks, rate
              limiting where configured, and permission checks on uploaded
              files. Tara uses Google sign-in, so protect access to your
              Google account and devices. No system is perfectly secure.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Your Choices And Rights</h2>
            <p className="mt-3">
              Depending on where you live, you may have rights to access,
              correct, delete, export, or object to certain uses of your
              personal information. You may also request information about
              categories of data collected and shared. To make a request,
              contact us using the contact information below.
            </p>
            <p className="mt-3">
              We may need to verify your identity before fulfilling a request.
              Some records may be retained when required for security, legal,
              fraud prevention, payment, or accounting reasons.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Children</h2>
            <p className="mt-3">
              Tara is not intended for children under 13. Do not use Tara if you
              are under 13. If we learn that a child under 13 has provided
              personal information, we will take appropriate steps to delete it.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Changes</h2>
            <p className="mt-3">
              We may update this Privacy Policy as Tara changes. The updated
              date above shows when this policy was last revised.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Contact</h2>
            <p className="mt-3">
              For privacy questions or requests, contact the Tara Workspace
              operator at{" "}
              <a className="text-accent hover:underline" href="mailto:contact@taraspace.space">
                contact@taraspace.space
              </a>
              .
            </p>
          </section>
        </div>
      </article>
    </MarketingPageShell>
  );
}
