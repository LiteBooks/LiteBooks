import { useNavigate } from "react-router-dom";
import { Command } from "cmdk";
import { Dialog as RDialog } from "radix-ui";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeftRight, BookUser, CornerDownLeft, Landmark, Monitor, Moon, Search, Sun } from "lucide-react";
import { useApp } from "../context";
import { spring } from "@/lib/motion";
import { useTheme } from "@/lib/theme";
import { createActions, ownerTabs, primaryNav, reportTabs, settingsNav } from "@/lib/nav";

/**
 * ⌘K: jump to any screen, account, contact, or recent transaction, or start
 * creating something, without hunting through menus.
 */
export default function CommandMenu({ open, onOpenChange }) {
  const { session, options } = useApp();
  const { setTheme } = useTheme();
  const navigate = useNavigate();
  const go = (to) => { onOpenChange(false); navigate(to); };

  const pages = [
    ...primaryNav(session),
    ...ownerTabs(session).filter((tab) => tab.to !== "/owners/").map((tab) => ({ ...tab, label: `Owners · ${tab.label}` })),
    ...reportTabs().filter((tab) => tab.to !== "/reports/").map((tab) => ({ ...tab, label: `Reports · ${tab.label}` })),
    ...settingsNav(session).flatMap((group) => group.items).map((item) => ({ ...item, label: `Settings · ${item.label}` })),
  ];

  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <RDialog.Portal forceMount>
            <RDialog.Overlay asChild forceMount>
              <motion.div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[2px] dark:bg-black/55" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} />
            </RDialog.Overlay>
            <RDialog.Content asChild forceMount>
              <motion.div
                className="fixed top-[14vh] left-1/2 z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-surface shadow-lg"
                initial={{ opacity: 0, scale: 0.97, y: -6 }}
                animate={{ opacity: 1, scale: 1, y: 0, transition: spring }}
                exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.1 } }}
              >
                <RDialog.Title className="sr-only">Search LiteBooks</RDialog.Title>
                <RDialog.Description className="sr-only">Jump to a page, record, or action</RDialog.Description>
                <Command loop className="flex max-h-[min(28rem,70vh)] flex-col">
                  <div className="flex items-center gap-2.5 border-b border-border px-4">
                    <Search className="size-4 text-muted-foreground" />
                    <Command.Input autoFocus placeholder="Search pages, accounts, contacts, transactions…" className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-subtle-foreground" />
                  </div>
                  <Command.List className="overflow-y-auto p-2 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-subtle-foreground">
                    <Command.Empty className="py-10 text-center text-sm text-muted-foreground">No results</Command.Empty>
                    {createActions(session).length > 0 && (
                      <Command.Group heading="Create">
                        {createActions(session).map((action) => <Item key={action.to} icon={action.icon} onSelect={() => go(action.to)} value={`new ${action.label}`}>New {action.label.toLowerCase()}</Item>)}
                      </Command.Group>
                    )}
                    <Command.Group heading="Go to">
                      {pages.map((page) => <Item key={page.to} icon={page.icon} onSelect={() => go(page.to)}>{page.label}</Item>)}
                    </Command.Group>
                    {options?.accounts?.length > 0 && (
                      <Command.Group heading="Accounts">
                        {options.accounts.filter((account) => account.is_active !== false).map((account) => <Item key={`a${account.id}`} icon={Landmark} value={`account ${account.code} ${account.name}`} onSelect={() => go(`/accounts/${account.id}/`)} meta={account.code}>{account.name}</Item>)}
                      </Command.Group>
                    )}
                    {options?.contacts?.length > 0 && (
                      <Command.Group heading="Contacts">
                        {options.contacts.map((contact) => <Item key={`c${contact.id}`} icon={BookUser} value={`contact ${contact.name}`} onSelect={() => go(`/contacts/${contact.id}/edit/`)} meta={contact.kind_label}>{contact.name}</Item>)}
                      </Command.Group>
                    )}
                    {options?.entries?.length > 0 && (
                      <Command.Group heading="Transactions">
                        {options.entries.slice(0, 200).map((entry) => <Item key={`e${entry.id}`} icon={ArrowLeftRight} value={`transaction ${entry.number} ${entry.description}`} onSelect={() => go(`/transactions/${entry.id}/`)} meta={entry.number}>{entry.description}</Item>)}
                      </Command.Group>
                    )}
                    <Command.Group heading="Appearance">
                      <Item icon={Sun} onSelect={() => { setTheme("light"); onOpenChange(false); }} value="theme light mode">Light mode</Item>
                      <Item icon={Moon} onSelect={() => { setTheme("dark"); onOpenChange(false); }} value="theme dark mode">Dark mode</Item>
                      <Item icon={Monitor} onSelect={() => { setTheme("system"); onOpenChange(false); }} value="theme system">Match system</Item>
                    </Command.Group>
                  </Command.List>
                  <div className="flex items-center gap-3 border-t border-border bg-surface-2/60 px-4 py-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><CornerDownLeft className="size-3.5" />to open</span>
                    <span>↑↓ to move</span>
                    <span className="ml-auto">Esc to close</span>
                  </div>
                </Command>
              </motion.div>
            </RDialog.Content>
          </RDialog.Portal>
        )}
      </AnimatePresence>
    </RDialog.Root>
  );
}

function Item({ icon: Icon, children, meta, ...props }) {
  return (
    <Command.Item {...props} className="group flex h-10 cursor-pointer data-[disabled]:cursor-not-allowed items-center gap-3 rounded-lg px-2.5 text-sm text-foreground outline-none data-[selected=true]:bg-accent">
      {Icon && <Icon className="size-4 shrink-0 text-muted-foreground group-data-[selected=true]:text-primary" />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {meta && <span className="num shrink-0 text-xs text-subtle-foreground">{meta}</span>}
    </Command.Item>
  );
}
