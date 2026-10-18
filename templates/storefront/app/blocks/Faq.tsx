import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '../components/ui/accordion';

export type Question = { question: string; answer: string };

const QUESTIONS: Question[] = [];

export function Faq({ items = QUESTIONS }: { items?: Question[] }) {
  if (!items.length) return null;
  return (
    <section className="site max-w-3xl py-16">
      <h2 className="text-2xl tracking-tight md:text-3xl">Questions</h2>
      <Accordion type="single" collapsible className="mt-6">
        {items.map((item, index) => (
          <AccordionItem key={item.question} value={`faq-${index}`}>
            <AccordionTrigger className="text-base">{item.question}</AccordionTrigger>
            <AccordionContent className="text-muted-foreground leading-relaxed whitespace-pre-line">{item.answer}</AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}
