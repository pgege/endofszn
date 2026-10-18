# Radix and the components in app/components/ui

The components in `app/components/ui` are small wrappers in the shadcn style: Radix primitives for behaviour and accessibility, Tailwind for looks. Change their classes freely; keep the Radix structure, which carries the keyboard and screen-reader support.

## Button

`<Button variant="default | secondary | outline | ghost | link | destructive" size="default | sm | lg | icon">`. `asChild` hands the button's look to its child, which is how a link looks like a button:

```tsx
<Button asChild size="lg">
  <Link to="/collections/all">Shop the collection</Link>
</Button>
```

An icon-only button needs a name: `<Button size="icon" aria-label="Open the menu"><Menu aria-hidden /></Button>`.

## Sheet (a Radix Dialog)

A panel that slides in, for menus, filters, size guides or a cart drawer:

```tsx
<Sheet>
  <SheetTrigger asChild>
    <Button variant="outline">Size guide</Button>
  </SheetTrigger>
  <SheetContent side="bottom">
    <SheetHeader>
      <SheetTitle>Size guide</SheetTitle>
      <SheetDescription>Chest and length in centimetres.</SheetDescription>
    </SheetHeader>
    {/* content */}
  </SheetContent>
</Sheet>
```

- `side` is `right` (the default), `left`, `top` or `bottom`.
- Every sheet needs a `SheetTitle`. Without one Radix logs an error, which the studio reports as a fault. Hide it visually with `className="sr-only"` if the design has no visible title. Give it a `SheetDescription`, or pass `aria-describedby={undefined}` to `SheetContent`.
- Control it with `open` and `onOpenChange` when something else opens or closes it, such as closing the menu after a link is clicked; `SheetClose asChild` wraps a button that closes it.
- It renders in a portal at the end of the page, traps focus and closes on Escape; there's no need to add those yourself.

## Accordion

```tsx
<Accordion type="single" collapsible defaultValue="shipping">
  <AccordionItem value="shipping">
    <AccordionTrigger>Shipping</AccordionTrigger>
    <AccordionContent>Orders leave within two working days.</AccordionContent>
  </AccordionItem>
</Accordion>
```

`type="multiple"` lets several stay open, with `defaultValue` as a list. Each `value` is unique and not empty.

## Select

```tsx
<Select value={size} onValueChange={setSize}>
  <SelectTrigger aria-label="Size" className="w-40">
    <SelectValue placeholder="Choose a size" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="m">M</SelectItem>
  </SelectContent>
</Select>
```

- Item values are non-empty strings; use the placeholder for "nothing chosen".
- A product's options often read better as a row of buttons (`aria-pressed`) than as a select; use a select for long lists.
- `SelectGroup`, `SelectLabel` and `SelectSeparator` group long lists.

## Label and Separator

`<Label htmlFor="email">Email</Label>` beside `<Input id="email" />`; every field has a label. `<Separator />` is a divider, `orientation="vertical"` inside a row; `decorative` hides it from screen readers.

## Styling by state

Radix sets data attributes that Tailwind can style: `data-[state=open]:rotate-180` on an accordion chevron, `data-[state=checked]:`, `data-[disabled]:opacity-50`, `data-[side=bottom]:`.

## Other primitives

Only the packages in `package.json` are installed: accordion, dialog, label, select, separator and slot. For tabs, popovers, tooltips or menus, install the Radix package following the add-a-package recipe, then write a wrapper beside the others.
