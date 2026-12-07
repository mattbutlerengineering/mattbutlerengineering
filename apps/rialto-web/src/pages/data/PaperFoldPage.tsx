import { useState } from "react";
import {
  Button,
  Card,
  DataList,
  Divider,
  Heading,
  PaperFold,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";

const SIZES = ["sm", "md", "lg"] as const;

function Course({ title, dishes }: { title: string; dishes: readonly string[] }) {
  return (
    <Stack gap="sm">
      <Heading level={3} size={5}>
        {title}
      </Heading>
      <Divider />
      {dishes.map((dish) => (
        <Text key={dish} variant="detail" color="secondary">
          {dish}
        </Text>
      ))}
    </Stack>
  );
}

function MenuCard() {
  const [open, setOpen] = useState(true);

  return (
    <Stack gap="lg" align="center">
      <PaperFold
        role="group"
        aria-label="Dinner menu"
        open={open}
        cover={
          <Stack gap="xs" align="center">
            <Text variant="display">Dinner</Text>
            <Text variant="caption" color="secondary">
              Tonight&apos;s menu
            </Text>
          </Stack>
        }
        start={
          <Course title="Starters" dishes={["Burrata, charred leeks", "Oysters, mignonette"]} />
        }
        end={<Course title="Desserts" dishes={["Olive oil cake", "Dark chocolate tart"]} />}
      >
        <Course title="Mains" dishes={["Braised short rib", "Wild mushroom risotto"]} />
      </PaperFold>
      <Button size="sm" variant="secondary" onClick={() => setOpen((value) => !value)}>
        {open ? "Fold menu" : "Unfold menu"}
      </Button>
    </Stack>
  );
}

export function PaperFoldPage() {
  return (
    <ComponentPageLayout
      name="PaperFold"
      description="A tri-fold sheet of paper for rare reveal moments: a tasting menu, an invitation, a confirmed booking. The side flaps swing open in 3D around their creases, with grain and crease shading drawn from theme tokens."
    >
      <Section title="Menu Card">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <MenuCard />
        </Card>
      </Section>

      <Section title="Sizes">
        <Stack gap="xl">
          {SIZES.map((size) => (
            <PaperFold key={size} size={size} start="Left" end="Right">
              Size {size}
            </PaperFold>
          ))}
        </Stack>
      </Section>

      <Section title="Props">
        <PropsTable component="PaperFold" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            {
              label: "Folded",
              value: "The three panels are inert and hidden; only the cover is read",
            },
            { label: "Naming", value: 'Add role="group" and aria-label to name the sheet' },
            {
              label: "Reduced motion",
              value: "prefers-reduced-motion → the sheet snaps between folded and open",
            },
            { label: "Right to left", value: "The flaps and crease shading mirror under dir=rtl" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}
