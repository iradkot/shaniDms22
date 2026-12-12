import {mergeSavedFoodItem} from 'app/containers/forms/Food/useFoodItemSubmission';
import {saveLegacyFoodItem} from 'app/hooks/foods/saveLegacyFoodItem';
import type {PhotoFile} from 'react-native-vision-camera';

const mockCreate = jest.fn();
const mockEdit = jest.fn();
const mockUpload = jest.fn();
const mockImageRef = jest.fn();
const mockCollection = jest.fn();
const mockUser = jest.fn();
jest.mock('@react-navigation/native', () => ({useNavigation: jest.fn()}));
jest.mock('@react-native-firebase/app', () => ({getApp: () => ({})}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: () => ({currentUser: mockUser()}),
}));
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: () => 'database',
  collection: (...args: unknown[]) => mockCollection(...args),
  doc: (_items: unknown, id = 'generated') => ({id}),
  setDoc: (...args: unknown[]) => mockCreate(...args),
  updateDoc: (...args: unknown[]) => mockEdit(...args),
  getDoc: async (target: unknown) => ({data: () => target}),
}));
jest.mock('@react-native-firebase/storage', () => ({
  getStorage: () => 'bucket',
  ref: (...args: unknown[]) => mockImageRef(...args),
  putFile: (...args: unknown[]) => mockUpload(...args),
  getDownloadURL: async () => 'new-image',
}));

const meal = {
  id: 'meal',
  name: 'Rice',
  image: 'existing-image',
  timestamp: 1234,
  notes: '',
  score: 0,
  carbs: 10,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUser.mockReturnValue({uid: 'owner'});
});

it('appends a new meal and replaces edited IDs in place even after historical duplicates', () => {
  const other = {...meal, id: 'other'};
  const updated = {...meal, carbs: 20};
  expect(mergeSavedFoodItem([other], meal)).toEqual([other, meal]);
  expect(mergeSavedFoodItem([meal, other, meal], updated)).toEqual([
    updated,
    other,
  ]);
});

it('updates the existing document without uploading the old image or sending chart data', async () => {
  const item = {
    ...meal,
    image: {uri: meal.image},
    tags: ['lunch'],
    bgData: [12],
  };
  await saveLegacyFoodItem({kind: 'edit', item});
  expect(mockCollection).toHaveBeenCalledWith(
    'database',
    'users',
    'owner',
    'legacyFoodItems',
  );
  expect(mockEdit).toHaveBeenCalledWith(
    {id: 'meal'},
    {
      ...meal,
      tags: ['lunch'],
      ownerProductUserId: 'owner',
      schemaVersion: 1,
    },
  );
  expect(mockUpload).not.toHaveBeenCalled();
  expect(mockCreate).not.toHaveBeenCalled();
});

it('creates a document and uploads only to its owner-scoped image path', async () => {
  const item = {...meal, image: {path: '/photo.jpg'} as PhotoFile};
  await saveLegacyFoodItem({kind: 'create', item});
  expect(mockImageRef).toHaveBeenCalledWith(
    'bucket',
    'users/owner/food_item_images/generated',
  );
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockCreate).toHaveBeenCalledWith(
    {id: 'generated'},
    {
      ...meal,
      id: 'generated',
      image: 'new-image',
      ownerProductUserId: 'owner',
      schemaVersion: 1,
    },
  );
  expect(mockEdit).not.toHaveBeenCalled();
});

it('performs no writes when signed out', async () => {
  mockUser.mockReturnValue(null);
  await expect(
    saveLegacyFoodItem({
      kind: 'edit',
      item: {...meal, image: {uri: meal.image}},
    }),
  ).rejects.toThrow('Sign in');
  expect(mockCollection).not.toHaveBeenCalled();
  expect(mockUpload).not.toHaveBeenCalled();
});
