import {getApp} from '@react-native-firebase/app';
import {getAuth} from '@react-native-firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getFirestore,
  setDoc,
  updateDoc,
} from '@react-native-firebase/firestore';
import {
  getDownloadURL,
  getStorage,
  putFile,
  ref,
} from '@react-native-firebase/storage';
import type {
  FoodItemDTO,
  AddFoodItem,
  EditFoodItem,
} from 'app/types/food.types';
import {imagePathToUri} from 'app/utils/image.utils';

type FoodSave =
  | {kind: 'create'; item: AddFoodItem}
  | {kind: 'edit'; item: EditFoodItem};

export const saveLegacyFoodItem = async (
  request: FoodSave,
): Promise<FoodItemDTO> => {
  const app = getApp();
  const user = getAuth(app).currentUser;
  if (!user) {
    throw new Error(
      request.kind === 'create'
        ? 'Sign in before saving a meal.'
        : 'Sign in before editing a meal.',
    );
  }
  const items = collection(
    getFirestore(app),
    'users',
    user.uid,
    'legacyFoodItems',
  );
  const target =
    request.kind === 'create' ? doc(items) : doc(items, request.item.id);
  const item = request.item;
  let image: string;
  if ('path' in item.image) {
    const imageRef = ref(
      getStorage(app),
      `users/${user.uid}/food_item_images/${target.id}`,
    );
    await putFile(imageRef, imagePathToUri(item.image.path), {
      contentType: 'image/jpeg',
    });
    image = await getDownloadURL(imageRef);
  } else {
    image = item.image.uri;
  }

  // Do not persist chart fields from formatted meals or caller-supplied ownership.
  const data = {
    schemaVersion: 1,
    ownerProductUserId: user.uid,
    id: target.id,
    name: item.name,
    carbs: Number(item.carbs),
    notes: item.notes,
    score: item.score,
    timestamp: Number(item.timestamp),
    image,
    ...(item.tags === undefined ? {} : {tags: item.tags}),
  };
  if (request.kind === 'create') {
    await setDoc(target, data);
  } else {
    await updateDoc(target, data);
  }
  const saved = (await getDoc(target)).data();
  if (!saved) throw new Error('Saved meal is unavailable.');
  return saved as FoodItemDTO;
};
