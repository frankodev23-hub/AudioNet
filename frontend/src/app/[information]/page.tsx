import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CustomerInformation from "@/components/CustomerInformation";
import { information, type InformationPage } from "@/lib/customer-information";

export function generateStaticParams() {
  return Object.keys(information).map((route) => ({ information: route }));
}

function resolvePage(route: string): InformationPage {
  if (!Object.hasOwn(information, route)) notFound();
  return route as InformationPage;
}

export async function generateMetadata({ params }: PageProps<"/[information]">): Promise<Metadata> {
  const page = resolvePage((await params).information);
  return { title: `${information[page].es.title} | AudioNet` };
}

export default async function InformationRoute({ params }: PageProps<"/[information]">) {
  return <CustomerInformation page={resolvePage((await params).information)} />;
}
