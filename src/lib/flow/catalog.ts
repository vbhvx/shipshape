/** Public catalog of starter prompts. "Use template" opens the builder with the prompt filled in. */
export interface Template {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  prompt: string;
}

export const TEMPLATES: Template[] = [
  { id: 'kanban', title: 'Kanban sprint board', summary: 'Columns, priorities and status metrics.', tags: ['productivity', 'board'], prompt: 'Build a Kanban and sprint task board with workflow columns, priority tags, status metrics, dark mode, browser persistence and CSV export.' },
  { id: 'todo', title: 'Task list', summary: 'Add, complete and remove tasks.', tags: ['productivity', 'starter'], prompt: 'Build a simple to-do list where I can add, complete and remove tasks, with tasks saved in the browser.' },
  { id: 'telemetry', title: 'Latency and usage dashboard', summary: 'Charts and tables for request telemetry.', tags: ['analytics', 'dashboard'], prompt: 'Build an analytics dashboard for API latency and usage with time-range filters, charts, an errors table and CSV export.' },
  { id: 'saas-landing', title: 'SaaS landing page', summary: 'Hero, features, pricing and sign-up form.', tags: ['marketing', 'landing'], prompt: 'Build a SaaS marketing landing page with a hero, feature grid, pricing tiers, FAQ and an email sign-up form.' },
  { id: 'storefront', title: 'Small storefront', summary: 'Products, cart and checkout summary.', tags: ['commerce'], prompt: 'Build a small online store with a product grid, product search, a shopping cart and an order summary page.' },
  { id: 'crm', title: 'Customer tracker', summary: 'Contacts, notes and pipeline stages.', tags: ['business', 'crm'], prompt: 'Build a lightweight CRM with contacts, notes, pipeline stages and a filterable contact table.' },
  { id: 'habits', title: 'Habit tracker', summary: 'Daily streaks and weekly view.', tags: ['personal'], prompt: 'Build a habit tracker with daily check-ins, streak counts and a weekly overview.' },
  { id: 'blog', title: 'Blog with admin', summary: 'Posts, drafts and a simple editor.', tags: ['content'], prompt: 'Build a blog with a post list, post pages, drafts and a simple admin editor.' },
];

export function templateHref(t: Template): string {
  return `/applications?prompt=${encodeURIComponent(t.prompt)}`;
}
