import heroFeast from '@/src/assets/images/hero_gourmet_feast_1795439424233.jpg';
import smashBurger from '@/src/assets/images/menu_smash_burger_1795439424702.jpg';
import woodfiredPizza from '@/src/assets/images/menu_woodfired_pizza_1795439423463.jpg';
import grilledBowl from '@/src/assets/images/menu_grilled_bowl_1795439425219.jpg';
import sidesDrinks from '@/src/assets/images/menu_sides_drinks_1795439423726.jpg';

export const HERO_BANNER_IMAGE = heroFeast;

export const MENU_IMAGES: Record<string, string> = {
  smash_burger: smashBurger,
  woodfired_pizza: woodfiredPizza,
  grilled_bowl: grilledBowl,
  sides_drinks: sidesDrinks,
};

export function getMenuImage(key: string): string {
  return MENU_IMAGES[key] || smashBurger;
}
