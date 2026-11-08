/**
 * One titled box on the dashboard. A <section> with a label lets a screen reader jump between boxes.
 * @param {{ title: string, children: import('react').ReactNode }} props
 */
export default function Panel({ title, children }) {
  return (
    <section className="panel" aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
