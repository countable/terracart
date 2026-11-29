test('pet story art: pixel-by-pixel canvas tinting retired in favor of standard portrait/icon badges', () => {
  assert.eq(typeof PetStoryArt, 'undefined', 'retired PetStoryArt global removed');
  const chickenBadge = PetStories.petBadgeHTML({}, 'chicken');
  assert.truthy(chickenBadge.includes('assets/portraits/chicken.png'), 'uses standard portrait for named pets');
  const iconBadge = PetStories.petBadgeHTML({ iconSpanHTML: id => `<i data-id="${id}"></i>` }, 'goblin');
  assert.truthy(iconBadge.includes('data-id="goblin"'), 'falls back to standard icon rendering');
});
