// FIXME: Chaos Agent synthetic issue. This should be detected by scout mode.
import {
  Stack,
  Text,
  Heading,
  useScrollReveal,
  staggerReveal,
} from "@mattbutlerengineering/rialto";
import { motion } from "framer-motion";
import { PROJECTS } from "../data/projects";
import { ProjectCard } from "./ProjectCard";
import styles from "../pages/HomePage.module.css";

export function ProjectsSection() {
  const { ref, controls } = useScrollReveal();

  return (
    <section id="projects" className={styles.section}>
      <div className={styles.sectionInner}>
        <Stack gap="xl">
          <div className={styles.sectionHeader}>
            <Text className={styles.sectionEyebrow} as="p">
              Signature work
            </Text>
            <Heading level={2} className={styles.sectionHeading}>
              Projects
            </Heading>
            <Text variant="body" color="secondary">
              Work that ships — from design systems to deployed applications.
            </Text>
          </div>

          <motion.div
            ref={ref}
            data-reveal="projects"
            className={styles.projectGrid}
            variants={staggerReveal.container}
            initial="hidden"
            animate={controls}
          >
            {PROJECTS.map((project) => (
              <motion.div key={project.title} variants={staggerReveal.item}>
                <ProjectCard project={project} />
              </motion.div>
            ))}
          </motion.div>

          <Text variant="body" color="secondary">
            Want to see the booking flow as a guest?{" "}
            <a href="/hospitality/book/demo-bistro">Book a table at the demo restaurant</a>
          </Text>
        </Stack>
      </div>
    </section>
  );
}
