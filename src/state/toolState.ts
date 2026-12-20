// Favorites and recently used tools, persisted per user via VS Code's globalState.
// Takes a minimal store interface so it can be tested without VS Code.

import { Recipe, validateRecipe, MAX_RECIPES, MAX_RECIPE_JSON, BUILT_IN_RECIPES } from "../workbench/recipes";

export interface KeyValueStore {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): PromiseLike<void>;
}

const FAVORITES_KEY = "devtool.favorites";
const RECENT_KEY = "devtool.recent";
export const MAX_RECENT = 5;
// The Toolbox keeps its own lists: its tool ids are transform ids, which differ from the sidebar tool ids.
const TOOLBOX_FAVORITES_KEY = "devtool.toolbox.favorites";
const TOOLBOX_RECENT_KEY = "devtool.toolbox.recent";
export const MAX_TOOLBOX_RECENT = 8;
const RECIPES_KEY = "devtool.toolbox.recipes";

export type RecipeSaved = { ok: true } | { ok: false; message: string };

export class ToolState {
  constructor(private readonly store: KeyValueStore) {}

  getFavorites(): string[] {
    return this.store.get<string[]>(FAVORITES_KEY, []);
  }

  isFavorite(toolId: string): boolean {
    return this.getFavorites().includes(toolId);
  }

  toggleFavorite(toolId: string): PromiseLike<void> {
    const current = this.getFavorites();
    const next = current.includes(toolId) ? current.filter((id) => id !== toolId) : [...current, toolId];
    return this.store.update(FAVORITES_KEY, next);
  }

  getRecent(): string[] {
    return this.store.get<string[]>(RECENT_KEY, []);
  }

  getToolboxFavorites(): string[] {
    return this.store.get<string[]>(TOOLBOX_FAVORITES_KEY, []);
  }

  toggleToolboxFavorite(toolId: string): PromiseLike<void> {
    const current = this.getToolboxFavorites();
    const next = current.includes(toolId) ? current.filter((id) => id !== toolId) : [...current, toolId];
    return this.store.update(TOOLBOX_FAVORITES_KEY, next);
  }

  getToolboxRecent(): string[] {
    return this.store.get<string[]>(TOOLBOX_RECENT_KEY, []);
  }

  markToolboxUsed(toolId: string): PromiseLike<void> {
    const next = [toolId, ...this.getToolboxRecent().filter((id) => id !== toolId)].slice(0, MAX_TOOLBOX_RECENT);
    return this.store.update(TOOLBOX_RECENT_KEY, next);
  }

  // Saved recipes. Anything stored that no longer validates (for example a transform that was removed) is dropped.
  getRecipes(): Recipe[] {
    const stored = this.store.get<unknown[]>(RECIPES_KEY, []);
    if (!Array.isArray(stored)) return [];
    const out: Recipe[] = [];
    for (const item of stored.slice(0, MAX_RECIPES)) {
      const r = validateRecipe(item);
      if (r.ok) out.push(r.recipe);
    }
    return out;
  }

  // Saves a recipe, replacing a saved one with the same name (case does not matter).
  async saveRecipe(recipe: unknown): Promise<RecipeSaved> {
    const checked = validateRecipe(recipe);
    if (!checked.ok) return checked;
    if (JSON.stringify(checked.recipe).length > MAX_RECIPE_JSON)
      return { ok: false, message: "That recipe is too large to save." };
    const key = checked.recipe.name.toLowerCase();
    if (BUILT_IN_RECIPES.some((b) => b.name.toLowerCase() === key)) {
      return { ok: false, message: "That name is used by a built-in recipe. Choose another name." };
    }
    const current = this.getRecipes();
    const exists = current.some((r) => r.name.toLowerCase() === key);
    if (!exists && current.length >= MAX_RECIPES) {
      return { ok: false, message: `You can save at most ${MAX_RECIPES} recipes. Delete one first.` };
    }
    const next = exists
      ? current.map((r) => (r.name.toLowerCase() === key ? checked.recipe : r))
      : [...current, checked.recipe];
    await this.store.update(RECIPES_KEY, next);
    return { ok: true };
  }

  async renameRecipe(from: string, to: string): Promise<RecipeSaved> {
    const current = this.getRecipes();
    const target = current.find((r) => r.name === from);
    if (!target) return { ok: false, message: "That recipe no longer exists." };
    const name = to.trim();
    const checked = validateRecipe({ ...target, name });
    if (!checked.ok) return checked;
    if (BUILT_IN_RECIPES.some((b) => b.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, message: "That name is used by a built-in recipe. Choose another name." };
    }
    if (current.some((r) => r.name !== from && r.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, message: "A recipe with that name already exists." };
    }
    await this.store.update(
      RECIPES_KEY,
      current.map((r) => (r.name === from ? checked.recipe : r))
    );
    return { ok: true };
  }

  async deleteRecipe(name: string): Promise<void> {
    await this.store.update(
      RECIPES_KEY,
      this.getRecipes().filter((r) => r.name !== name)
    );
  }

  // Clears favourites and recent tools. Used by the "Clear Favourites and Recent Tools" command.
  async reset(): Promise<void> {
    await this.store.update(FAVORITES_KEY, []);
    await this.store.update(RECENT_KEY, []);
    await this.store.update(TOOLBOX_FAVORITES_KEY, []);
    await this.store.update(TOOLBOX_RECENT_KEY, []);
  }

  markUsed(toolId: string): PromiseLike<void> {
    const next = [toolId, ...this.getRecent().filter((id) => id !== toolId)].slice(0, MAX_RECENT);
    return this.store.update(RECENT_KEY, next);
  }
}
